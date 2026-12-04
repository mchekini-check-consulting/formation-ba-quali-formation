"""SCRUM-248 « Connecter l'application à Yousign (sandbox) » : variables d'environnement, contrôle au démarrage,
« Tester la connexion » (GET /yousign/, POST /yousign/test) ; pas de webhook (décision métier). Aucun appel réseau :
l'ouverture de l'adresse est simulée. Clé de ces tests : valeur fictive."""

import io
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError, URLError

from django.apps import apps
from django.core.management import call_command
from django.test import Client, SimpleTestCase, TestCase

from config import env_local
from quali_formation import yousign
from quali_formation.tests import connecter

CLE = 'cle-fictive-des-tests'
URL = 'https://api-sandbox.yousign.app/v3'
CONFIGURE = {'YOUSIGN_API_KEY': CLE, 'YOUSIGN_BASE_URL': URL}


def configuration(**valeurs):
    """Variables Yousign de l'environnement pour un test (celles de backend/.env du poste sont remplacées)."""
    return mock.patch.dict(os.environ, {**CONFIGURE, **valeurs})


def journal(logs):
    """Tout ce qui a été journalisé : messages et champs de chaque ligne."""
    return json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)


class FichierEnvLocalTests(SimpleTestCase):
    def test_lit_les_variables_sans_ecraser_celles_de_l_environnement(self):
        with tempfile.TemporaryDirectory() as dossier:
            chemin = Path(dossier) / '.env'
            chemin.write_text('# commentaire\n\nSCRUM248_A=valeur-a\nSCRUM248_B="valeur b"\nSCRUM248_C=du-fichier\n'
                              'ligne sans egal\n', encoding='utf-8')
            with mock.patch.dict(os.environ, {'SCRUM248_C': 'de-la-plateforme'}):
                env_local.charger(chemin)
                self.assertEqual(os.environ['SCRUM248_A'], 'valeur-a')
                self.assertEqual(os.environ['SCRUM248_B'], 'valeur b')
                self.assertEqual(os.environ['SCRUM248_C'], 'de-la-plateforme')
        for nom in ('SCRUM248_A', 'SCRUM248_B'):
            os.environ.pop(nom, None)

    def test_fichier_absent_rien_a_faire(self):
        env_local.charger(Path(tempfile.gettempdir()) / 'aucun-fichier-scrum-248.env')

    def test_env_ignore_par_git_et_par_l_image(self):
        backend = Path(__file__).resolve().parent.parent
        self.assertIn('.env', (backend / '.gitignore').read_text(encoding='utf-8').split())
        self.assertIn('.env', (backend / '.dockerignore').read_text(encoding='utf-8').split())
        exemple = (backend / '.env.example').read_text(encoding='utf-8').splitlines()
        self.assertIn('YOUSIGN_API_KEY=', exemple)
        self.assertFalse([ligne for ligne in exemple if 'WEBHOOK' in ligne])  # pas de webhook (décision métier)


class DemarrageYousignTests(SimpleTestCase):
    def test_ca2_variable_manquante_erreur_claire_sans_la_cle(self):
        with configuration(YOUSIGN_BASE_URL=''), self.assertLogs('quali_formation.metier', 'ERROR') as logs:
            apps.get_app_config('quali_formation').ready()  # même appel qu'au démarrage
        self.assertEqual(logs.records[0].getMessage(),
                         'Configuration Yousign incomplète : variable(s) manquante(s) : YOUSIGN_BASE_URL')
        self.assertEqual(logs.records[0].errorCode, 'YOUSIGN_CONFIGURATION_INCOMPLETE')
        self.assertEqual(logs.records[0].layer, 'service')
        self.assertNotIn(CLE, journal(logs))

    def test_ca2_plusieurs_variables_manquantes(self):
        with configuration(YOUSIGN_API_KEY='', YOUSIGN_BASE_URL='  '), \
                self.assertLogs('quali_formation.metier', 'ERROR') as logs:
            self.assertEqual(yousign.verifier_configuration(), ['YOUSIGN_API_KEY', 'YOUSIGN_BASE_URL'])
        self.assertIn('YOUSIGN_API_KEY, YOUSIGN_BASE_URL', logs.records[0].getMessage())

    def test_configuration_complete_aucune_erreur(self):
        # Pas de webhook : YOUSIGN_WEBHOOK_SECRET n'est pas attendu, son absence n'est pas une erreur
        with configuration(YOUSIGN_WEBHOOK_SECRET=''), self.assertNoLogs('quali_formation.metier', 'ERROR'):
            self.assertEqual(yousign.verifier_configuration(), [])


class FauxYousign:
    """Remplace urlopen : retient la requête envoyée, répond ou lève `erreur`."""

    def __init__(self, erreur=None):
        self.erreur = erreur
        self.requetes = []

    def __call__(self, requete, timeout):
        self.requetes.append((requete, timeout))
        if self.erreur:
            raise self.erreur
        return mock.MagicMock()


class TesterConnexionTests(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)

    def lancer_test(self, faux, **valeurs):
        with configuration(**valeurs), mock.patch.object(yousign.client_yousign, '_ouvrir', faux), \
                self.assertLogs('quali_formation.metier', 'INFO') as logs:
            reponse = self.client.post('/yousign/test')
        self.assertEqual(reponse.status_code, 200)
        return reponse.json(), logs

    def test_ca1_ca4_appel_authentifie_reussi_avec_la_date(self):
        faux = FauxYousign()
        resultat, logs = self.lancer_test(faux)
        self.assertEqual(resultat['statut'], 'REUSSI')
        self.assertIsNone(resultat['motif'])
        self.assertRegex(resultat['date'], r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}')
        requete, delai = faux.requetes[0]
        self.assertEqual(requete.full_url, f'{URL}/workspaces?limit=1')
        self.assertEqual(requete.get_header('Authorization'), f'Bearer {CLE}')
        self.assertEqual(delai, yousign.DELAI_SECONDES)
        self.assertEqual(logs.records[-1].getMessage(), 'Test de connexion Yousign : REUSSI')
        self.assertEqual(getattr(logs.records[-1], 'utilisateur.id'), str(self.compte.id))
        self.assertNotIn(CLE, journal(logs))

    def test_ca4_echec_avec_son_motif(self):
        cas = [
            (HTTPError(URL, 401, 'Unauthorized', {}, None), 'CLE_REFUSEE'),
            (HTTPError(URL, 403, 'Forbidden', {}, None), 'CLE_REFUSEE'),
            (HTTPError(URL, 500, 'Erreur', {}, None), 'API_HTTP_500'),
            (TimeoutError(), 'DELAI_DEPASSE'),
            (URLError(TimeoutError()), 'DELAI_DEPASSE'),
            (URLError('nom inconnu'), 'API_INJOIGNABLE'),
        ]
        for erreur, motif in cas:
            with self.subTest(motif=motif):
                resultat, logs = self.lancer_test(FauxYousign(erreur))
                self.assertEqual((resultat['statut'], resultat['motif']), ('ECHEC', motif))
                self.assertTrue(resultat['date'])
                self.assertEqual(getattr(logs.records[-1], 'resultat.motif'), motif)
                self.assertNotIn(CLE, journal(logs))

    def test_ca2_configuration_incomplete_echec_sans_appel(self):
        faux = FauxYousign()
        resultat, _ = self.lancer_test(faux, YOUSIGN_API_KEY='')
        self.assertEqual((resultat['statut'], resultat['motif']), ('ECHEC', 'CONFIGURATION_INCOMPLETE'))
        self.assertEqual(faux.requetes, [])

    def test_adresse_avec_barre_finale(self):
        faux = FauxYousign()
        self.lancer_test(faux, YOUSIGN_BASE_URL=f'{URL}/')
        self.assertEqual(faux.requetes[0][0].full_url, f'{URL}/workspaces?limit=1')

    def test_non_connecte_401(self):
        self.assertEqual(Client().post('/yousign/test').status_code, 401)
        self.assertEqual(Client().get('/yousign/').status_code, 401)


class EtatConnexionTests(TestCase):
    def setUp(self):
        connecter(self.client)

    def test_carte_des_parametres_sans_la_cle(self):
        with configuration():
            reponse = self.client.get('/yousign/')
        self.assertEqual(reponse.json(), {'connecte': True, 'environnement': 'Sandbox', 'adresse_api': URL})
        self.assertNotIn(CLE, reponse.content.decode())

    def test_non_connecte_si_une_variable_manque(self):
        with configuration(YOUSIGN_API_KEY=''):
            self.assertFalse(self.client.get('/yousign/').json()['connecte'])
        with configuration(YOUSIGN_BASE_URL=''):
            etat = self.client.get('/yousign/').json()
        self.assertEqual((etat['connecte'], etat['environnement'], etat['adresse_api']), (False, None, None))

    def test_environnement_production(self):
        self.assertEqual(yousign.environnement('https://api.yousign.app/v3'), 'Production')

    def test_pas_de_webhook(self):
        # Décision métier : aucune route ouverte à Yousign (les statuts seront lus en interrogeant Yousign)
        with configuration():
            self.assertEqual(Client().post('/yousign/webhook', b'{}', content_type='application/json').status_code, 404)


class FausseReponse:
    """Réponse simulée de Yousign (corps JSON), utilisable avec « with »."""

    def __init__(self, corps):
        self.corps = corps

    def __enter__(self):
        return self

    def __exit__(self, *erreur):
        return False

    def read(self):
        return self.corps


DEMANDE = '8b1a3f0e-6c2d-4f51-9a7e-2d4c6b8e0f13'
# Réponse de Yousign : le statut, mais aussi les signataires (données personnelles à ne jamais journaliser)
REPONSE = json.dumps({'id': DEMANDE, 'status': 'ongoing', 'name': 'Convention Paul Garnier',
                      'signers': [{'info': {'first_name': 'Paul', 'last_name': 'Garnier',
                                            'email': 'paul.garnier@exemple.fr'}}]}).encode()


class LireStatutTests(SimpleTestCase):
    """CA5 : statut d'une demande de signature, sans rien de personnel dans les journaux (RG-S24 : pas de webhook)."""

    def lire(self, ouvrir, demande=DEMANDE, **valeurs):
        with configuration(**valeurs), self.assertLogs('quali_formation.metier', 'INFO') as logs:
            resultat = yousign.ClientYousign(ouvrir=ouvrir).lire_statut(demande)
        return resultat, logs

    def test_ca5_statut_lu_appel_authentifie_rien_de_personnel_dans_les_journaux(self):
        requetes = []

        def ouvrir(requete, timeout):
            requetes.append(requete)
            return FausseReponse(REPONSE)
        resultat, logs = self.lire(ouvrir)
        self.assertEqual(resultat, {'statut': 'REUSSI', 'statut_demande': 'ongoing', 'motif': None})
        self.assertEqual(requetes[0].full_url, f'{URL}/signature_requests/{DEMANDE}')
        self.assertEqual(requetes[0].get_header('Authorization'), f'Bearer {CLE}')
        self.assertEqual(requetes[0].get_method(), 'GET')
        self.assertEqual(logs.records[-1].getMessage(), "Statut d'une demande Yousign lu : REUSSI")
        self.assertEqual(getattr(logs.records[-1], 'resultat.statut_demande'), 'ongoing')
        for secret_ou_personnel in (CLE, 'Paul', 'Garnier', 'paul.garnier@exemple.fr'):
            self.assertNotIn(secret_ou_personnel, journal(logs))

    def test_ca5_echecs_avec_leur_motif(self):
        cas = (
            (HTTPError(URL, 404, 'Not Found', {}, None), 'API_HTTP_404'),
            (HTTPError(URL, 401, 'Unauthorized', {}, None), 'CLE_REFUSEE'),
            (URLError(TimeoutError()), 'DELAI_DEPASSE'),
            (URLError('refus'), 'API_INJOIGNABLE'),
        )
        for erreur, motif in cas:
            with self.subTest(motif):
                resultat, _ = self.lire(FauxYousign(erreur))
                self.assertEqual(resultat, {'statut': 'ECHEC', 'statut_demande': None, 'motif': motif})

    def test_reponse_sans_statut_ou_illisible(self):
        for corps in (b'{"id": "x"}', b'pas du json', b'[]'):
            with self.subTest(corps):
                resultat, _ = self.lire(lambda requete, timeout, c=corps: FausseReponse(c))
                self.assertEqual(resultat['motif'], 'REPONSE_INVALIDE')

    def test_identifiant_invalide_aucun_appel(self):
        faux = FauxYousign()
        resultat, _ = self.lire(faux, demande='../workspaces?x=1')
        self.assertEqual(resultat['motif'], 'IDENTIFIANT_INVALIDE')
        self.assertEqual(faux.requetes, [])

    def test_configuration_incomplete_aucun_appel(self):
        faux = FauxYousign()
        resultat, _ = self.lire(faux, YOUSIGN_API_KEY='')
        self.assertEqual(resultat['motif'], 'CONFIGURATION_INCOMPLETE')
        self.assertEqual(faux.requetes, [])

    def test_commande_yousign_statut(self):
        sortie = io.StringIO()
        with configuration(), mock.patch.object(yousign.client_yousign, '_ouvrir',
                                                lambda requete, timeout: FausseReponse(REPONSE)):
            call_command('yousign_statut', DEMANDE, stdout=sortie)
        self.assertIn('Statut de la demande : ongoing', sortie.getvalue())
        self.assertNotIn('Garnier', sortie.getvalue())
        sortie = io.StringIO()
        with configuration():
            call_command('yousign_statut', 'pas-un-identifiant', stdout=sortie)
        self.assertIn('Lecture impossible : IDENTIFIANT_INVALIDE', sortie.getvalue())


class CleHorsDuDepotTests(SimpleTestCase):
    """CA3 : la clé API n'est dans aucun fichier suivi par Git, et .env n'est jamais suivi."""

    racine = Path(__file__).resolve().parents[2]

    def git(self, *arguments):
        if shutil.which('git') is None or not (self.racine / '.git').exists():
            self.skipTest('Git absent (image des tests) : vérifié sur le poste')
        return subprocess.run(['git', *arguments], cwd=self.racine, capture_output=True, text=True, check=False)

    def test_aucun_fichier_env_suivi_par_git(self):
        suivis = self.git('ls-files').stdout.splitlines()
        self.assertFalse([f for f in suivis if Path(f).name == '.env' or Path(f).name.startswith('.env.')
                          and not f.endswith('.example')])

    def test_la_cle_du_poste_n_est_dans_aucun_fichier_du_depot(self):
        fichier = self.racine / 'backend' / '.env'
        cles = [ligne.split('=', 1)[1].strip().strip('"') for ligne in
                (fichier.read_text(encoding='utf-8').splitlines() if fichier.exists() else [])
                if ligne.startswith('YOUSIGN_API_KEY=')]
        if not cles or not cles[0]:
            self.skipTest('Pas de clé dans backend/.env sur ce poste')
        trouve = self.git('grep', '-l', '-F', '-e', cles[0], 'HEAD', '--')
        self.assertEqual(trouve.stdout, '', 'la clé Yousign est dans un fichier du dépôt')  # jamais la clé elle-même
