"""SCRUM-234 « Passer de « Modèles » à « Bibliothèque » » : GET /bibliotheque/ (RG27, RG30, RG36, RG60)."""

from django.test import Client, TestCase

from quali_formation.models import (
    Formation,
    Formulaire,
    ModeleFormation,
    TypeFormulaire,
    TypeModele,
)
from quali_formation.tests import connecter, connecter_existant


class BibliothequeTests(TestCase):
    URL = '/bibliotheque/'

    def setUp(self):
        self.compte = connecter(self.client)
        self.numero = 0

    def formation(self, intitule, statut=Formation.Statut.BROUILLON, proprietaire=None, modele=True):
        self.numero += 1
        formation = Formation.objects.create(reference=f'F-{self.numero}', intitule=intitule, statut=statut,
                                             proprietaire=proprietaire or self.compte)
        if modele:
            ModeleFormation.objects.create(formation=formation, type='CONVOCATION', contenu='<p>Convocation</p>')
        return formation

    def intitules(self):
        return [f['intitule'] for f in self.client.get(self.URL).json()['formations']]

    def test_ca2_formation_avec_un_modele_propre_id_et_nom(self):
        excel = self.formation('Excel intermédiaire')
        reponse = self.client.get(self.URL)
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json(), {'formations': [{'id': excel.pk, 'intitule': 'Excel intermédiaire', 'nombre_documents': 1}]})

    def test_ca2_rg27_formation_archivee_jamais_renvoyee(self):
        self.formation('Excel intermédiaire')
        self.formation('Ancienne formation', Formation.Statut.ARCHIVEE)
        self.assertEqual(self.intitules(), ['Excel intermédiaire'])

    def test_rg60_formation_sans_element_propre_pas_de_tuile(self):
        self.formation('Excel intermédiaire')
        self.formation('Sans modèle', modele=False)
        self.assertEqual(self.intitules(), ['Excel intermédiaire'])

    def test_une_seule_tuile_par_formation_avec_plusieurs_modeles(self):
        excel = self.formation('Excel intermédiaire')
        ModeleFormation.objects.create(formation=excel, type='CONTRAT', contenu='<p>Contrat</p>')
        self.assertEqual(self.intitules(), ['Excel intermédiaire'])

    def test_formation_d_un_autre_organisme_jamais_renvoyee(self):
        self.formation('Autre centre', proprietaire=connecter(self.client, 'autre@organisme-b.fr'))
        connecter_existant(self.client, self.compte)
        self.formation('Excel intermédiaire')
        self.assertEqual(self.intitules(), ['Excel intermédiaire'])

    def test_rg36_ordre_alphabetique_sans_majuscules_ni_accents(self):
        for intitule in ('gestion de projet agile', 'Écrire pour le web', 'Excel intermédiaire', 'Anglais'):
            self.formation(intitule)
        self.assertEqual(self.intitules(),
                         ['Anglais', 'Écrire pour le web', 'Excel intermédiaire', 'gestion de projet agile'])

    def test_aucune_formation(self):
        self.assertEqual(self.client.get(self.URL).json(), {'formations': []})

    def test_non_connecte_401(self):
        reponse = Client().get(self.URL)
        self.assertEqual(reponse.status_code, 401)
        self.assertEqual(reponse.json()['code'], 'NON_CONNECTE')

    def test_pas_de_log_metier_pour_la_lecture(self):
        self.formation('Excel intermédiaire')
        with self.assertNoLogs('quali_formation.metier', level='INFO'):
            self.client.get(self.URL)


class NombreDocumentsTests(TestCase):
    """SCRUM-276 : nombre de documents du dossier de chaque formation (carré de l'accueil de la Bibliothèque)."""

    def test_modeles_documents_crees_et_copies_de_questionnaires(self):
        compte = connecter(self.client)
        excel = Formation.objects.create(reference='F-1', intitule='Excel intermédiaire', proprietaire=compte)
        ModeleFormation.objects.create(formation=excel, type=TypeModele.CONVOCATION, contenu='<p>x</p>')
        ModeleFormation.objects.create(formation=excel, origine=ModeleFormation.Origine.CREE, nom='Fiche', contenu='<p>y</p>')
        Formulaire.objects.create(organisme=compte.organisme, type=TypeFormulaire.QUESTIONNAIRE, nom='Copie', contenu={},
                                  formation=excel, statut=Formulaire.Statut.PERSONNALISE)
        [formation] = self.client.get('/bibliotheque/').json()['formations']
        self.assertEqual((formation['intitule'], formation['nombre_documents']), ('Excel intermédiaire', 3))
