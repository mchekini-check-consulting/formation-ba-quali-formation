"""SCRUM-294 « Brouillon de session » : GET / POST /sessions/brouillons/, GET / PUT / DELETE /sessions/brouillons/<id>/,
POST /sessions/brouillons/<id>/creer."""

from datetime import date
from unittest import mock

from django.test import TestCase

from quali_formation.models import Apprenant, Envoi, Formateur, Formation, Session
from quali_formation.tests import connecter, connecter_existant, creer_centre


class BrouillonSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        self.nadia = Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad', email='nadia@exemple.fr')
        self.lucie = Apprenant.objects.create(organisme=org, prenom='Lucie', nom='Bernard', email='lucie@exemple.fr')
        self.marc = Apprenant.objects.create(organisme=org, prenom='Marc', nom='Petit', email='marc@exemple.fr')
        patch = mock.patch('quali_formation.emargement.envoyer_liens', return_value=0)
        self.liens = patch.start()
        self.addCleanup(patch.stop)

    def enregistrer(self, url='/sessions/brouillons/', methode='post', **donnees):
        return getattr(self.client, methode)(url, {'formation': self.formation.pk, **donnees}, content_type='application/json')

    def complet(self, **autres):
        return {'formation': self.formation.pk, 'date_debut': '2027-01-25', 'date_fin': '2027-01-26', 'duree_heures': '14',
                'modalite': 'PRESENTIEL', 'lieu': 'Lyon', 'nombre_places': 2, 'formateurs': [self.nadia.pk],
                'apprenants': [self.lucie.pk, self.marc.pk], **autres}

    def test_ca2_brouillon_avec_seulement_la_formation_puis_rouvert(self):
        reponse = self.enregistrer()
        self.assertEqual(reponse.status_code, 201)
        brouillon = reponse.json()
        self.assertEqual((brouillon['statut'], brouillon['date_debut'], brouillon['etape_brouillon'], brouillon['formation_intitule']),
                         ('BROUILLON', None, 1, 'Excel avancé'))
        # Les saisies suivantes (étape 3, apprenants cochés) remplacent le brouillon
        url = f"/sessions/brouillons/{brouillon['id']}/"
        reponse = self.enregistrer(url, 'put', lieu='Lyon', etape_brouillon=3, formateurs=[self.nadia.pk], apprenants=[self.lucie.pk])
        self.assertEqual(reponse.status_code, 200)
        relu = self.client.get(url).json()
        self.assertEqual((relu['lieu'], relu['etape_brouillon'], relu['formateurs'], relu['apprenants']),
                         ('Lyon', 3, [self.nadia.pk], [self.lucie.pk]))
        self.assertEqual([b['id'] for b in self.client.get('/sessions/brouillons/').json()], [brouillon['id']])

    def test_brouillon_sans_formation_ou_d_un_autre_centre_refuse(self):
        self.assertEqual(self.client.post('/sessions/brouillons/', {}, content_type='application/json').status_code, 400)
        autre = Formateur.objects.create(organisme=creer_centre(), prenom='Paul', nom='Durand', email='paul@exemple.fr')
        reponse = self.enregistrer(formateurs=[autre.pk])
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'PERSONNE_INTROUVABLE'))
        etrangere = Formation.objects.create(reference='F-2', intitule='Autre', proprietaire=connecter(self.client, 'x@autre.fr'))
        connecter_existant(self.client, self.compte)
        reponse = self.client.post('/sessions/brouillons/', {'formation': etrangere.pk}, content_type='application/json')
        self.assertEqual(reponse.status_code, 404)

    def test_ca4_brouillon_ni_fiche_ni_liste_ni_compteur_puis_supprime(self):
        brouillon = self.enregistrer(apprenants=[self.lucie.pk], formateurs=[self.nadia.pk]).json()
        self.assertEqual(self.client.get('/sessions/').json(), [])
        self.assertEqual(self.client.get(f"/sessions/{brouillon['id']}/").status_code, 404)
        self.assertEqual(self.client.get(f"/sessions/{brouillon['id']}/envois/").status_code, 404)
        self.assertEqual(self.client.get('/formateurs/').json()[0]['nombre_sessions'], 0)
        self.assertEqual(self.formation.sessions.count(), 0)
        self.assertFalse(Envoi.objects.exists())
        self.assertEqual(self.client.delete(f"/sessions/brouillons/{brouillon['id']}/").status_code, 204)
        self.assertFalse(Session.tous.exists())
        self.assertEqual(self.client.delete(f"/sessions/brouillons/{brouillon['id']}/").status_code, 404)

    def test_ca3_creer_la_session_depuis_le_brouillon(self):
        brouillon = self.enregistrer().json()
        url = f"/sessions/brouillons/{brouillon['id']}/creer"
        # Contrôles habituels : sans apprenant, refus
        reponse = self.client.post(url, self.complet(apprenants=[]), content_type='application/json')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (400, 'APPRENANT_REQUIS'))
        reponse = self.client.post(url, {'formation': self.formation.pk}, content_type='application/json')
        self.assertEqual(reponse.status_code, 400)
        reponse = self.client.post(url, self.complet(), content_type='application/json')
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual((reponse.json()['id'], reponse.json()['statut']), (brouillon['id'], 'PREVUE'))
        session = Session.objects.get(pk=brouillon['id'])
        self.assertEqual((session.date_debut, session.etape_brouillon, session.cofinancee_fse), (date(2027, 1, 25), None, False))
        self.liens.assert_called_once()
        # Plus un brouillon : ni dans les brouillons, ni « Créer » une 2e fois
        self.assertEqual(self.client.get('/sessions/brouillons/').json(), [])
        self.assertEqual(self.client.post(url, self.complet(), content_type='application/json').status_code, 404)

    def test_brouillon_d_un_autre_centre_introuvable(self):
        brouillon = self.enregistrer().json()
        connecter(self.client, 'autre@organisme.fr')
        self.assertEqual(self.client.get(f"/sessions/brouillons/{brouillon['id']}/").json()['code'], 'BROUILLON_INTROUVABLE')
        self.assertEqual(self.client.get('/sessions/brouillons/').json(), [])
