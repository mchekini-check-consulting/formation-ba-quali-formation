"""SCRUM-307 « Mettre en place le service IA avec Mistral » : adresse européenne, fournisseur interchangeable,
anonymisation, délai, vérification des réponses, journal sans texte, option « IA activée », POST /ia/test/, contrôle
au démarrage, commande de comparaison. Aucun appel réseau : FournisseurFaux ou urlopen simulé."""

import io
import json
import os
import tempfile
from pathlib import Path
from typing import ClassVar
from unittest import mock
from urllib.error import HTTPError, URLError

from django.core.management import call_command
from django.test import SimpleTestCase, TestCase

from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import (
    MESSAGE_INDISPONIBLE,
    IaIndisponible,
    IaReponseInvalide,
)
from quali_formation.ia.fournisseurs import (
    FournisseurBedrock,
    FournisseurFaux,
    FournisseurMistral,
)
from quali_formation.ia.service import (
    anonymiser,
    conforme,
    personnes_organisme,
    service_ia,
)
from quali_formation.models import (
    Apprenant,
    Entreprise,
    Formateur,
    Organisme,
    Utilisateur,
)
from quali_formation.tests import connecter, creer_centre

CLE = 'cle-mistral-fictive-des-tests'
MISTRAL = {'IA_FOURNISSEUR': 'mistral', 'MISTRAL_API_KEY': CLE, 'MISTRAL_BASE_URL': '', 'IA_MODELE': ''}
SCHEMA = {'type': 'object', 'required': ['titre', 'objectifs'],
          'properties': {'titre': {'type': 'string'}, 'objectifs': {'type': 'array', 'items': {'type': 'string'}}}}
REPONSE = {'titre': 'Excel intermédiaire', 'objectifs': ['Utiliser SI']}
TEXTE = 'Paul Martin a trouvé le jour 2 trop rapide'


def configuration(**valeurs):
    """Variables IA de l'environnement pour un test (celles de backend/.env du poste sont remplacées)."""
    return mock.patch.dict(os.environ, {**MISTRAL, **valeurs})


def journal(logs):
    return json.dumps([{**r.__dict__, 'msg': r.getMessage()} for r in logs.records], default=str, ensure_ascii=False)


class FauxReseau:
    """Remplace urlopen : garde la requête, renvoie `corps` (dict -> JSON) ou lève `erreur`."""

    def __init__(self, corps=None, erreur=None):
        self.corps, self.erreur, self.requetes = corps, erreur, []

    def __call__(self, requete, timeout):
        self.requetes.append((requete, timeout))
        if self.erreur is not None:
            raise self.erreur
        brut = self.corps if isinstance(self.corps, bytes) else json.dumps(self.corps).encode()
        return mock.MagicMock(**{'__enter__.return_value.read.return_value': brut})


def reponse_mistral(contenu):
    return {'choices': [{'message': {'content': contenu if isinstance(contenu, str) else json.dumps(contenu)}}]}


class AvecCentre(TestCase):
    def setUp(self):
        self.compte = connecter(self.client)
        self.organisme = self.compte.organisme

    def generer(self, contenu=TEXTE, personnes=None, schema=SCHEMA):
        return service_ia.generer(self.organisme, self.compte, 'programme', 'Propose une fiche.', contenu, schema, personnes)


class AdresseMistralTests(SimpleTestCase):
    def test_critere_1_appel_a_l_adresse_europeenne_avec_la_cle_et_le_format_json(self):
        reseau = FauxReseau(reponse_mistral(REPONSE))
        with configuration():
            self.assertEqual(FournisseurMistral(reseau).generer('Consignes', 'Texte', SCHEMA, 60), REPONSE)
        requete, delai = reseau.requetes[0]
        self.assertEqual(requete.full_url, 'https://api.eu.mistral.ai/v1/chat/completions')
        self.assertEqual(requete.get_header('Authorization'), f'Bearer {CLE}')
        self.assertEqual(delai, 60)
        corps = json.loads(requete.data)
        self.assertEqual(corps['model'], 'mistral-medium-latest')
        self.assertEqual(corps['response_format'], {'type': 'json_object'})
        self.assertEqual(corps['temperature'], 0.2)
        self.assertEqual([m['role'] for m in corps['messages']], ['system', 'user'])
        self.assertIn('"required": ["titre", "objectifs"]', corps['messages'][0]['content'])
        self.assertEqual(corps['messages'][1]['content'], 'Texte')

    def test_adresse_americaine_ou_inconnue_refusee_sans_appel(self):
        for url in ('https://api.mistral.ai/v1', 'http://api.eu.mistral.ai/v1', 'https://api.eu.mistral.ai.pirate.com/v1'):
            reseau = FauxReseau(reponse_mistral(REPONSE))
            with self.subTest(url=url), configuration(MISTRAL_BASE_URL=url), self.assertRaises(IaIndisponible) as e:
                FournisseurMistral(reseau).generer('C', 'T', SCHEMA, 60)
            self.assertEqual((e.exception.motif, reseau.requetes), ('CONFIGURATION', []))

    def test_modele_et_adresse_reglables(self):
        reseau = FauxReseau(reponse_mistral(REPONSE))
        with configuration(MISTRAL_BASE_URL='https://api.eu.mistral.ai/v1/', IA_MODELE='mistral-large-latest'):
            FournisseurMistral(reseau).generer('C', 'T', SCHEMA, 60)
        self.assertEqual(json.loads(reseau.requetes[0][0].data)['model'], 'mistral-large-latest')
        self.assertEqual(reseau.requetes[0][0].full_url, 'https://api.eu.mistral.ai/v1/chat/completions')

    def test_erreurs_http_reseau_delai_et_reponses_illisibles(self):
        cas = [(HTTPError('u', 401, 'x', {}, None), 'HTTP_401'), (HTTPError('u', 429, 'x', {}, None), 'HTTP_429'),
               (URLError(TimeoutError()), 'DELAI'), (TimeoutError(), 'DELAI'), (URLError('dns'), 'RESEAU')]
        for erreur, motif in cas:
            with self.subTest(motif=motif), configuration(), self.assertRaises(IaIndisponible) as e:
                FournisseurMistral(FauxReseau(erreur=erreur)).generer('C', 'T', SCHEMA, 60)
            self.assertEqual(e.exception.motif, motif)
        for corps in (b'pas du json', {'choices': []}, reponse_mistral('pas du json'), reponse_mistral('[1, 2]')):
            with self.subTest(corps=corps), configuration(), self.assertRaises(IaReponseInvalide):
                FournisseurMistral(FauxReseau(corps)).generer('C', 'T', SCHEMA, 60)

    def test_cle_absente_aucun_appel(self):
        reseau = FauxReseau(reponse_mistral(REPONSE))
        with configuration(MISTRAL_API_KEY=''), self.assertRaises(IaIndisponible) as e:
            FournisseurMistral(reseau).generer('C', 'T', SCHEMA, 60)
        self.assertEqual((e.exception.motif, reseau.requetes), ('CONFIGURATION', []))


class BedrockTests(SimpleTestCase):
    """SCRUM-315 : Claude via Amazon Bedrock, fournisseur par défaut ; modèle obligatoire, profil européen « eu. »."""
    MODELE = 'eu.anthropic.claude-sonnet-modele-de-test-v1:0'
    BEDROCK: ClassVar = {'IA_FOURNISSEUR': 'bedrock', 'BEDROCK_API_KEY': 'cle-bedrock-fictive', 'BEDROCK_REGION': 'eu-west-3',
                         'BEDROCK_MODELE': MODELE}

    def test_claude_en_region_europe_api_messages(self):
        reseau = FauxReseau({'content': [{'type': 'text', 'text': '```json\n' + json.dumps(REPONSE) + '\n```'}]})
        with configuration(**self.BEDROCK):
            self.assertEqual(FournisseurBedrock(reseau).generer('Consignes', 'Texte', SCHEMA, 60), REPONSE)
        requete = reseau.requetes[0][0]
        self.assertEqual(requete.full_url, 'https://bedrock-runtime.eu-west-3.amazonaws.com/model/'
                                           'eu.anthropic.claude-sonnet-modele-de-test-v1%3A0/invoke')
        self.assertEqual(requete.get_header('Authorization'), 'Bearer cle-bedrock-fictive')
        corps = json.loads(requete.data)
        self.assertEqual(corps['anthropic_version'], 'bedrock-2023-05-31')
        self.assertEqual(corps['messages'], [{'role': 'user', 'content': 'Texte'}])
        self.assertTrue(corps['system'].startswith('Consignes'))
        self.assertEqual(corps['max_tokens'], 4096)

    def test_sans_reglage_le_fournisseur_est_bedrock(self):
        with mock.patch.dict(os.environ, {'IA_FOURNISSEUR': ''}):
            self.assertEqual(fournisseurs.nom_actif(), 'bedrock')
            self.assertIsInstance(fournisseurs.fournisseur_actif(), FournisseurBedrock)
        with configuration(IA_FOURNISSEUR='mistral'):  # non-régression : Mistral reste disponible
            self.assertIsInstance(fournisseurs.fournisseur_actif(), FournisseurMistral)

    def test_modele_absent_ou_hors_europe_refuse_sans_appel(self):
        for modele in ('', 'anthropic.claude-sonnet-v1:0', 'us.anthropic.claude-sonnet-v1:0'):
            reseau = FauxReseau({})
            with configuration(**{**self.BEDROCK, 'BEDROCK_MODELE': modele}), self.assertRaises(IaIndisponible) as e:
                FournisseurBedrock(reseau).generer('C', 'T', SCHEMA, 60)
            self.assertEqual((e.exception.motif, reseau.requetes), ('CONFIGURATION', []))
            with configuration(**{**self.BEDROCK, 'BEDROCK_MODELE': modele}):
                self.assertEqual(fournisseurs.problemes_configuration(), ['BEDROCK_MODELE'])

    def test_reponse_coupee_refusee_et_limite_plus_haute_pour_les_grosses_reponses(self):
        texte = {'type': 'text', 'text': json.dumps(REPONSE)}
        with configuration(**self.BEDROCK), self.assertRaises(IaReponseInvalide):
            FournisseurBedrock(FauxReseau({'content': [texte], 'stop_reason': 'max_tokens'})).generer('C', 'T', SCHEMA, 60)
        reseau = FauxReseau({'content': [{'type': 'thinking', 'thinking': '…'}, texte], 'stop_reason': 'end_turn'})
        with configuration(**self.BEDROCK):
            self.assertEqual(FournisseurBedrock(reseau).generer('C', 'T', SCHEMA, 60, max_tokens=20000), REPONSE)
        self.assertEqual(json.loads(reseau.requetes[0][0].data)['max_tokens'], 8192)

    def test_region_hors_europe_ou_reponse_illisible(self):
        with configuration(**{**self.BEDROCK, 'BEDROCK_REGION': 'us-east-1'}), self.assertRaises(IaIndisponible) as e:
            FournisseurBedrock(FauxReseau({})).generer('C', 'T', SCHEMA, 60)
        self.assertEqual(e.exception.motif, 'CONFIGURATION')
        with configuration(**self.BEDROCK), self.assertRaises(IaReponseInvalide):
            FournisseurBedrock(FauxReseau({'content': None})).generer('C', 'T', SCHEMA, 60)


class ServiceIATests(AvecCentre):
    def test_critere_2_meme_appel_avec_le_faux_puis_mistral(self):
        with configuration(IA_FOURNISSEUR='faux'):
            self.assertEqual(self.generer(), {'titre': 'Texte proposé', 'objectifs': ['Texte proposé']})
        with configuration(), mock.patch('quali_formation.ia.fournisseurs.urlopen', FauxReseau(reponse_mistral(REPONSE))):
            self.assertEqual(self.generer(), REPONSE)

    def test_critere_3_nom_d_un_stagiaire_remplace_avant_l_envoi(self):
        Apprenant.objects.create(prenom='Paul', nom='Martin', email='p@exemple.fr', organisme=self.organisme)
        faux = FournisseurFaux(REPONSE)
        with mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=faux):
            self.generer('Paul Martin a trouvé le jour 2 trop rapide ; martin voudrait le support.')
        self.assertEqual(faux.appels[0]['contenu'], '[personne] a trouvé le jour 2 trop rapide ; [personne] voudrait le support.')
        self.assertEqual(faux.appels[0]['delai'], 60)

    def test_critere_4_delai_depasse_indisponible_rien_d_enregistre(self):
        lignes = (Organisme.objects.count(), Apprenant.objects.count())
        with configuration(), mock.patch('quali_formation.ia.fournisseurs.urlopen', FauxReseau(erreur=URLError(TimeoutError()))), \
                self.assertRaises(IaIndisponible) as e:
            self.generer()
        self.assertEqual((e.exception.motif, e.exception.message, e.exception.status_code), ('DELAI', MESSAGE_INDISPONIBLE, 503))
        self.assertEqual((Organisme.objects.count(), Apprenant.objects.count()), lignes)

    def test_critere_5_reponse_incomplete_ou_du_mauvais_type_rejetee(self):
        for reponse in ({'titre': 'X'}, {'titre': 'X', 'objectifs': 'pas une liste'}, {'titre': 3, 'objectifs': []},
                        {'titre': 'X', 'objectifs': [1]}):
            with self.subTest(reponse=reponse), \
                    mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=FournisseurFaux(reponse)), \
                    self.assertRaises(IaReponseInvalide) as e:
                self.generer()
            self.assertEqual(e.exception.message, MESSAGE_INDISPONIBLE)
        with configuration(), mock.patch('quali_formation.ia.fournisseurs.urlopen', FauxReseau(reponse_mistral('Voici'))), \
                self.assertRaises(IaReponseInvalide):
            self.generer()

    def test_critere_6_journal_sans_texte_envoye_ni_recu_ni_cle(self):
        Apprenant.objects.create(prenom='Paul', nom='Martin', email='p@exemple.fr', organisme=self.organisme)
        reponse = {'titre': 'Réponse secrète du modèle', 'objectifs': ['Objectif confidentiel']}
        with configuration(), mock.patch('quali_formation.ia.fournisseurs.urlopen', FauxReseau(reponse_mistral(reponse))), \
                self.assertLogs('quali_formation.metier', 'INFO') as logs:
            self.generer()
        ligne = vars(logs.records[-1])
        self.assertEqual(logs.records[-1].getMessage(), 'Appel IA programme : REUSSI')
        self.assertEqual({c: ligne[c] for c in ('layer', 'fonction', 'resultat.fournisseur', 'resultat.statut', 'organisme.id',
                                                'utilisateur.id')},
                         {'layer': 'service', 'fonction': 'programme', 'resultat.fournisseur': 'mistral',
                          'resultat.statut': 'REUSSI', 'organisme.id': str(self.organisme.pk), 'utilisateur.id': str(self.compte.pk)})
        self.assertIn('resultat.duree_ms', ligne)
        self.assertIn('durationMs', ligne)
        tout = journal(logs)
        for interdit in ('Paul', 'Martin', 'trop rapide', 'Propose une fiche', 'secrète', 'confidentiel', CLE):
            self.assertNotIn(interdit, tout)

    def test_journal_d_un_echec_motif_et_fournisseur(self):
        with configuration(), mock.patch('quali_formation.ia.fournisseurs.urlopen',
                                         FauxReseau(erreur=HTTPError('u', 500, 'x', {}, None))), \
                self.assertLogs('quali_formation.metier', 'ERROR') as logs, self.assertRaises(IaIndisponible):
            self.generer()
        ligne = vars(logs.records[-1])
        self.assertEqual(logs.records[-1].getMessage(), 'Appel IA programme : ECHEC HTTP_500')
        self.assertEqual((ligne['erreur.fournisseur'], ligne['errorCode']), ('mistral', 'IA_INDISPONIBLE'))
        self.assertNotIn(TEXTE, journal(logs))

    def test_critere_7_ia_desactivee_indisponible_et_lue_dans_les_parametres(self):
        self.assertIs(self.client.get('/organisme/parametres/').json()['identite']['ia_active'], True)
        Organisme.objects.filter(pk=self.organisme.pk).update(ia_active=False)
        self.organisme.refresh_from_db()
        faux = FournisseurFaux(REPONSE)
        with mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=faux), \
                self.assertLogs('quali_formation.metier', 'ERROR') as logs, self.assertRaises(IaIndisponible) as e:
            self.generer()
        self.assertEqual((e.exception.motif, faux.appels), ('DESACTIVEE', []))
        self.assertEqual(logs.records[-1].getMessage(), 'Appel IA programme : ECHEC DESACTIVEE')
        self.assertIs(self.client.get('/organisme/parametres/').json()['identite']['ia_active'], False)

    def test_ia_active_jamais_modifiee_par_les_parametres(self):
        valeurs = {'raison_sociale': 'Cap Compétences', 'adresse': '12 rue des Lilas, Paris', 'ia_active': False}
        reponse = self.client.put('/organisme/parametres/', {'section': 'identite', 'valeurs': valeurs},
                                  content_type='application/json')
        self.assertEqual(reponse.status_code, 200, reponse.content)
        self.organisme.refresh_from_db()
        self.assertTrue(self.organisme.ia_active)

    def test_fournisseur_inconnu(self):
        with configuration(IA_FOURNISSEUR='openai'), self.assertRaises(IaIndisponible) as e:
            self.generer()
        self.assertEqual((e.exception.motif, e.exception.fournisseur), ('CONFIGURATION', 'openai'))


class AnonymisationTests(AvecCentre):
    def test_prenom_nom_nom_prenom_nom_seul_sans_casse_ni_accents(self):
        personnes = [('Paul', 'Martin'), ('Hélène', 'Lefèvre'), ('Jean-Luc', 'Ba')]
        cas = {
            TEXTE: '[personne] a trouvé le jour 2 trop rapide',
            'MARTIN Paul est parti tôt': '[personne] est parti tôt',
            'martin seul': '[personne] seul',
            'Helene LEFEVRE et lefèvre': '[personne] et [personne]',
            'Jean-Luc Ba a aimé ; Ba seul reste (moins de 3 lettres), Martine aussi': '[personne] a aimé ; Ba seul reste '
                                                                                     '(moins de 3 lettres), Martine aussi',
        }
        for texte, attendu in cas.items():
            with self.subTest(texte=texte):
                self.assertEqual(anonymiser(texte, personnes), attendu)
        self.assertEqual(anonymiser('', personnes), '')
        self.assertEqual(anonymiser('Rien à cacher', []), 'Rien à cacher')

    def test_personnes_de_l_organisme_seulement(self):
        autre = creer_centre('Autre centre')
        Apprenant.objects.create(prenom='Paul', nom='Martin', email='p@exemple.fr', organisme=self.organisme)
        Formateur.objects.create(prenom='Inès', nom='Garnier', email='i@exemple.fr', organisme=self.organisme)
        Entreprise.objects.create(raison_sociale='Atelier', siret='12345678900012', organisme=self.organisme,
                                  interlocuteur_prenom='Sophie', interlocuteur_nom='Roux')
        Apprenant.objects.create(prenom='Lucie', nom='Bernard', email='l@exemple.fr', organisme=autre)
        Utilisateur.objects.filter(pk=self.compte.pk).update(prenom='Camille', nom='Durand')
        Organisme.objects.filter(pk=self.organisme.pk).update(representant_legal='Marc Petit', referent_handicap='Leroy',
                                                              contact_stagiaires='accueil@cap.fr')
        self.organisme.refresh_from_db()
        personnes = set(personnes_organisme(self.organisme))
        self.assertEqual(personnes, {('Paul', 'Martin'), ('Inès', 'Garnier'), ('Sophie', 'Roux'), ('Camille', 'Durand'),
                                     ('Marc', 'Petit'), ('', 'Leroy')})
        faux = FournisseurFaux(REPONSE)
        with mock.patch.object(fournisseurs, 'fournisseur_actif', return_value=faux):
            self.generer('Paul Martin et Lucie Bernard ; Leroy')
        self.assertEqual(faux.appels[0]['contenu'], '[personne] et Lucie Bernard ; [personne]')

    def test_schema_conforme(self):
        self.assertTrue(conforme({'n': 2, 'x': 1.5, 'b': False, 'o': {'a': 'z'}},
                                 {'type': 'object', 'properties': {'n': {'type': 'integer'}, 'x': {'type': 'number'},
                                  'b': {'type': 'boolean'}, 'o': {'type': 'object', 'required': ['a']}}}))
        self.assertFalse(conforme({'n': True}, {'type': 'object', 'properties': {'n': {'type': 'integer'}}}))
        self.assertTrue(conforme('libre', {}))


class RouteTestTests(AvecCentre):
    def test_gestionnaire_200_avec_le_faux_fournisseur(self):
        with configuration(IA_FOURNISSEUR='faux'):
            reponse = self.client.post('/ia/test/')
        self.assertEqual(reponse.status_code, 200)
        corps = reponse.json()
        self.assertEqual((corps['fournisseur'], corps['statut'], corps['motif']), ('faux', 'REUSSI', None))
        self.assertIsInstance(corps['duree_ms'], int)

    def test_echec_rendu_comme_un_resultat(self):
        with configuration(MISTRAL_API_KEY=''):
            corps = self.client.post('/ia/test/').json()
        self.assertEqual((corps['fournisseur'], corps['statut'], corps['motif']), ('mistral', 'ECHEC', 'CONFIGURATION'))

    def test_403_pour_un_non_gestionnaire_et_401_sans_connexion(self):
        Utilisateur.objects.filter(pk=self.compte.pk).update(role=Utilisateur.Role.UTILISATEUR)
        reponse = self.client.post('/ia/test/')
        self.assertEqual((reponse.status_code, reponse.json()['code']), (403, 'RESERVE_GESTIONNAIRE'))
        self.client.logout()
        self.assertEqual(self.client.post('/ia/test/').status_code, 401)


class DemarrageTests(SimpleTestCase):
    def test_cle_manquante_journalisee_sans_valeur_l_application_demarre(self):
        with configuration(MISTRAL_API_KEY=''), self.assertLogs('quali_formation.metier', 'ERROR') as logs:
            self.assertEqual(fournisseurs.verifier_configuration(), ['MISTRAL_API_KEY'])
        self.assertIn('MISTRAL_API_KEY', logs.records[0].getMessage())
        self.assertEqual((logs.records[0].errorCode, logs.records[0].variables), ('IA_CONFIGURATION_INCOMPLETE', 'MISTRAL_API_KEY'))

    def test_adresse_americaine_signalee_au_demarrage_sans_la_cle(self):
        with configuration(MISTRAL_BASE_URL='https://api.mistral.ai/v1'), self.assertLogs('quali_formation.metier', 'ERROR') as logs:
            self.assertEqual(fournisseurs.verifier_configuration(), ['MISTRAL_BASE_URL'])
        self.assertIn('api.eu.mistral.ai uniquement', logs.records[0].getMessage())
        self.assertNotIn(CLE, journal(logs))

    def test_configurations_completes_et_autres_fournisseurs(self):
        with configuration(), self.assertNoLogs('quali_formation.metier', 'ERROR'):
            self.assertEqual(fournisseurs.verifier_configuration(), [])
        with configuration(IA_FOURNISSEUR='faux', MISTRAL_API_KEY=''):
            self.assertEqual(fournisseurs.verifier_configuration(), [])
        with configuration(IA_FOURNISSEUR='bedrock', BEDROCK_API_KEY='', BEDROCK_REGION='us-east-1', BEDROCK_MODELE=''), \
                self.assertLogs('quali_formation.metier', 'ERROR') as logs:
            self.assertEqual(fournisseurs.verifier_configuration(), ['BEDROCK_API_KEY', 'BEDROCK_REGION', 'BEDROCK_MODELE'])
        self.assertIn('profil « eu.… »', logs.records[0].getMessage())
        with configuration(IA_FOURNISSEUR='bedrock', BEDROCK_API_KEY='cle', BEDROCK_REGION='eu-central-1',
                           BEDROCK_MODELE='eu.anthropic.claude-test'):
            self.assertEqual(fournisseurs.verifier_configuration(), [])
        with configuration(IA_FOURNISSEUR='openai'), self.assertLogs('quali_formation.metier', 'ERROR'):
            self.assertEqual(fournisseurs.verifier_configuration(), ['IA_FOURNISSEUR'])

    def test_variables_documentees_sans_valeur(self):
        backend = Path(__file__).resolve().parent.parent
        exemple = (backend / '.env.example').read_text(encoding='utf-8').splitlines()
        for nom in ('IA_FOURNISSEUR', 'IA_MODELE', 'MISTRAL_API_KEY', 'MISTRAL_BASE_URL', 'BEDROCK_API_KEY',
                    'BEDROCK_REGION', 'BEDROCK_MODELE'):
            self.assertTrue(any(ligne.startswith(f'{nom}=') for ligne in exemple), nom)
        # Aucune clé ni modèle écrit dans le fichier d'exemple
        for nom in ('BEDROCK_API_KEY', 'BEDROCK_MODELE', 'MISTRAL_API_KEY'):
            self.assertIn(f'{nom}=', exemple)
        self.assertIn('comparaison/', (backend / '.gitignore').read_text(encoding='utf-8').split())


class ComparaisonTests(SimpleTestCase):
    def test_trois_exemples_par_fournisseur_reponses_enregistrees(self):
        sortie = io.StringIO()
        with tempfile.TemporaryDirectory() as dossier, configuration(MISTRAL_API_KEY=''):
            call_command('comparer_ia', '--fournisseurs', 'faux,mistral', '--dossier', dossier, stdout=sortie)
            fichiers = sorted(p.name for p in Path(dossier).iterdir())
            programme = json.loads((Path(dossier) / 'faux-programme.json').read_text(encoding='utf-8'))
        self.assertEqual(fichiers, ['faux-programme.json', 'faux-quiz.json', 'faux-satisfaction.json',
                                    'mistral-programme.json', 'mistral-quiz.json', 'mistral-satisfaction.json'])
        self.assertEqual(programme['intitule'], 'Texte proposé')
        lignes = sortie.getvalue().splitlines()
        self.assertEqual(len(lignes), 6)
        self.assertRegex(lignes[0], r'^faux +programme +REUSSI +\d+ ms  envoyés : +\d+ car\.  reçus : +\d+ car\.$')
        self.assertIn('ECHEC CONFIGURATION', lignes[3])

    def test_reponse_non_conforme_signalee(self):
        sortie = io.StringIO()
        with tempfile.TemporaryDirectory() as dossier, \
                mock.patch.object(fournisseurs, 'fournisseur', return_value=FournisseurFaux({'autre': 1})):
            call_command('comparer_ia', '--fournisseurs', 'faux', '--dossier', dossier, stdout=sortie)
        self.assertIn('ECHEC REPONSE_INVALIDE', sortie.getvalue())
