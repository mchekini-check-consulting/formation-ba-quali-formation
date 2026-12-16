"""SCRUM-168 « Naviguer dans la fiche session » : GET /sessions/<id>/ (en-tête et nombres des onglets)."""

from datetime import date, time

from django.test import TestCase

from quali_formation.models import Apprenant, Entreprise, Formateur, Formation, Session
from quali_formation.tests import connecter


class FicheSessionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        org = self.compte.organisme
        self.formation = Formation.objects.create(reference='F-1', intitule='Excel avancé', proprietaire=self.compte)
        leroy = Entreprise.objects.create(organisme=org, raison_sociale='Atelier Leroy', siret='12345678900011')
        durand = Entreprise.objects.create(organisme=org, raison_sociale='Société Durand', siret='98765432100021')
        apprenants = [
            Apprenant.objects.create(organisme=org, prenom='Paul', nom='Garnier', email='p@exemple.fr',
                                     entreprise_cliente=durand),
            Apprenant.objects.create(organisme=org, prenom='Inès', nom='Moreau', email='i@exemple.fr',
                                     entreprise_cliente=leroy),
            Apprenant.objects.create(organisme=org, prenom='Léa', nom='Roux', email='l@exemple.fr',
                                     entreprise_cliente=leroy),
        ]
        self.session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 3),
                                              date_fin=date(2026, 12, 5), modalite='PRESENTIEL', lieu='Lyon',
                                              nombre_places=8)
        self.session.apprenants.set(apprenants)
        self.session.formateurs.add(Formateur.objects.create(organisme=org, prenom='Nadia', nom='Haddad',
                                                             email='n@exemple.fr'))

    def lire(self, pk=None):
        return self.client.get(f'/sessions/{pk or self.session.pk}/')

    def test_cas_nominal_en_tete_et_nombres_des_onglets(self):
        reponse = self.lire()
        self.assertEqual(reponse.status_code, 200)
        fiche = reponse.json()
        # SCRUM-267 : demi-journées du Planning (vérifiées dans test_horaires_feuille_emargement)
        self.assertEqual(len(fiche.pop('demi_journees')), 4)  # jeudi 3 et vendredi 4 (samedi 5 : pas de feuille)
        # Maquette L3 : jours du calendrier de l'Aperçu, ceux du planning (le samedi n'en fait pas partie)
        self.assertEqual(fiche.pop('jours'), ['2026-12-03', '2026-12-04'])
        self.assertEqual(fiche, {
            'id': self.session.pk, 'formation_id': self.formation.pk, 'formation_intitule': 'Excel avancé',
            'date_debut': '2026-12-03', 'date_fin': '2026-12-05', 'heure_debut': None, 'heure_fin': None,
            'modalite': 'PRESENTIEL', 'lieu': 'Lyon', 'lien_classe_virtuelle': '', 'duree_heures': None,
            'nombre_places': 8,
            'formateurs': [{'id': self.session.formateurs.get().pk, 'prenom': 'Nadia', 'nom': 'Haddad'}],
            'entreprises': ['Atelier Leroy', 'Société Durand'],
            'nombre_apprenants': 3, 'nombre_formateurs': 1, 'nombre_entreprises': 2, 'nombre_jours': 3,
            'statut': 'PREVUE', 'date_annulation': None,  # SCRUM-32
        })

    def test_distanciel_sans_entreprise_et_nom_saisi_non_compte(self):
        org = self.compte.organisme
        session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 10),
                                         date_fin=date(2026, 12, 10), modalite='DISTANCIEL', nombre_places=6)
        session.apprenants.set([
            Apprenant.objects.create(organisme=org, prenom='Ana', nom='Lopez', email='a@exemple.fr'),
            Apprenant.objects.create(organisme=org, prenom='Tom', nom='Petit', email='t@exemple.fr'),
        ])
        fiche = self.lire(session.pk).json()
        self.assertEqual((fiche['modalite'], fiche['entreprises'], fiche['nombre_entreprises'], fiche['nombre_jours']),
                         ('DISTANCIEL', [], 0, 1))
        # SCRUM-181 : un ancien apprenant dont l'entreprise n'est qu'un nom saisi ne compte pas (entreprises clientes)
        session.apprenants.add(Apprenant.objects.create(organisme=org, prenom='Eva', nom='Blanc', email='e@exemple.fr',
                                                        entreprise='Acme'))
        fiche = self.lire(session.pk).json()
        self.assertEqual((fiche['entreprises'], fiche['nombre_entreprises']), ([], 0))

    def test_apercu_duree_et_lien_de_la_classe_virtuelle(self):
        # SCRUM-231 (maquette H1) : durée en heures (nombre) et lien de la classe virtuelle d'une session à distance
        session = Session.objects.create(formation=self.formation, date_debut=date(2026, 12, 10),
                                         date_fin=date(2026, 12, 11), modalite='DISTANCIEL', duree_heures='10.50',
                                         lien_classe_virtuelle='https://visio.exemple.fr/abc', nombre_places=6)
        fiche = self.lire(session.pk).json()
        self.assertEqual((fiche['duree_heures'], fiche['lien_classe_virtuelle'], fiche['lieu']),
                         (10.5, 'https://visio.exemple.fr/abc', ''))

    def test_horaires_des_anciennes_sessions(self):
        self.session.heure_debut, self.session.heure_fin = time(9), time(17, 30)
        self.session.save()
        fiche = self.lire().json()
        self.assertEqual((fiche['heure_debut'], fiche['heure_fin']), ('09:00:00', '17:30:00'))

    def test_session_d_un_autre_centre_404(self):
        connecter(self.client, 'autre@organisme.fr')
        reponse = self.lire()
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_session_inexistante_404(self):
        reponse = self.lire(999999)
        self.assertEqual((reponse.status_code, reponse.json()['code']), (404, 'SESSION_INTROUVABLE'))

    def test_non_connecte_401(self):
        self.client.logout()
        self.assertEqual(self.lire().status_code, 401)


class JoursSessionTests(TestCase):
    """Maquette L3 : jours du calendrier de l'Aperçu (planning s'il existe, sinon jours ouvrés)."""

    def test_jours_du_planning_dans_l_ordre_sans_doublon(self):
        from quali_formation.services import SessionService
        demi_journees = [{'date': date(2026, 12, 8)}, {'date': date(2026, 12, 7)}, {'date': date(2026, 12, 8)}]
        self.assertEqual(SessionService._jours_session(None, demi_journees), [date(2026, 12, 7), date(2026, 12, 8)])

    def test_sans_planning_jours_ouvres_entre_debut_et_fin(self):
        from quali_formation.services import SessionService
        session = Session(date_debut=date(2026, 12, 4), date_fin=date(2026, 12, 8))  # vendredi au mardi
        self.assertEqual(SessionService._jours_session(session, []),
                         [date(2026, 12, 4), date(2026, 12, 7), date(2026, 12, 8)])
