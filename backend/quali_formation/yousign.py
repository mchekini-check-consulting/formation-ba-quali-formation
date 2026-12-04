"""SCRUM-248 : connexion de l'application à Yousign (signature électronique, sandbox).

Configuration par variables d'environnement, jamais dans le code ni dans Git (backend/.env en local, secrets de la
plateforme sinon) :
  YOUSIGN_API_KEY        clé de l'API, envoyée dans l'en-tête « Authorization: Bearer {clé} »
  YOUSIGN_BASE_URL       adresse de l'API (sandbox : https://api-sandbox.yousign.app/v3)

Pas de webhook (décision du 03/12/2026, RG-S22, RG-S24) : le statut d'une demande de signature est lu en
interrogeant Yousign (lire_statut) ; la vérification automatique toutes les 5 minutes viendra avec une autre US.

Logs : jamais la clé, ni rien de personnel (la réponse de Yousign nomme les signataires : seul le statut est gardé). Au démarrage, une variable manquante est écrite en error (son nom seulement) ; l'application
démarre quand même. Test de connexion : identifiant de l'utilisateur, statut et motif d'échec.
"""

import json
import logging
import os
import uuid
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from django.utils import timezone

from quali_formation.logging.log_metier import log_metier

logger = logging.getLogger("quali_formation.metier")

CLE_API = 'YOUSIGN_API_KEY'
URL_API = 'YOUSIGN_BASE_URL'
VARIABLES = (CLE_API, URL_API)

# Appel de test : liste des espaces de travail (aucune donnée personnelle), un seul élément suffit
CHEMIN_TEST = '/workspaces?limit=1'
DELAI_SECONDES = 10

# Statut d'une demande de signature (RG-S24) : GET /signature_requests/{id}
CHEMIN_DEMANDE = '/signature_requests/{}'

REUSSI = 'REUSSI'
ECHEC = 'ECHEC'


def _valeur(nom):
    return os.environ.get(nom, '').strip()


def variables_manquantes():
    """Noms des variables Yousign absentes ou vides (jamais leur valeur)."""
    return [nom for nom in VARIABLES if not _valeur(nom)]


def verifier_configuration():
    """Au démarrage (apps.py) : une erreur claire par configuration incomplète, sans valeur ; ne bloque pas."""
    manquantes = variables_manquantes()
    if manquantes:
        logger.error(f"Configuration Yousign incomplète : variable(s) manquante(s) : {', '.join(manquantes)}", extra={
            "layer": "service",
            "class": "yousign",
            "method": "verifier_configuration",
            "errorCode": "YOUSIGN_CONFIGURATION_INCOMPLETE",
            "variables": ', '.join(manquantes),
        })
    return manquantes


def environnement(url):
    return 'Sandbox' if 'sandbox' in url else 'Production'


def etat():
    """Carte « Signature électronique (Yousign) » des Paramètres : configurée ou non, sans aucune valeur secrète."""
    url = _valeur(URL_API)
    return {
        'connecte': bool(_valeur(CLE_API) and url),
        'environnement': environnement(url) if url else None,
        'adresse_api': url or None,
    }


def _motif(erreur):
    """Motif d'échec de l'appel, pour l'écran et le log (jamais le message, qui peut contenir l'adresse appelée)."""
    if isinstance(erreur, HTTPError):
        return 'CLE_REFUSEE' if erreur.code in (401, 403) else f'API_HTTP_{erreur.code}'
    if isinstance(erreur, TimeoutError) or isinstance(getattr(erreur, 'reason', None), TimeoutError):
        return 'DELAI_DEPASSE'
    return 'API_INJOIGNABLE'


class ClientYousign:
    def __init__(self, ouvrir=urlopen):
        self._ouvrir = ouvrir  # remplacé dans les tests : aucun appel réseau

    @log_metier("service", champs=["utilisateur.id", "resultat.statut", "resultat.motif"],
                message="Test de connexion Yousign : {resultat.statut}")
    def tester(self, utilisateur=None):
        """« Tester la connexion » : appel authentifié à l'API. → {'statut': 'REUSSI' | 'ECHEC', 'motif', 'date'}."""
        date = timezone.now()
        if not (_valeur(CLE_API) and _valeur(URL_API)):
            return {'statut': ECHEC, 'motif': 'CONFIGURATION_INCOMPLETE', 'date': date}
        try:
            with self._appeler(CHEMIN_TEST):
                pass
        except (URLError, TimeoutError, OSError, ValueError) as e:
            return {'statut': ECHEC, 'motif': _motif(e), 'date': date}
        return {'statut': REUSSI, 'motif': None, 'date': date}


    def _appeler(self, chemin):
        requete = Request(f"{_valeur(URL_API).rstrip('/')}{chemin}", headers={
            'Authorization': f'Bearer {_valeur(CLE_API)}', 'Accept': 'application/json', 'User-Agent': 'quali-formation'})
        return self._ouvrir(requete, timeout=DELAI_SECONDES)

    @log_metier("service", champs=["resultat.statut", "resultat.statut_demande", "resultat.motif"],
                message="Statut d'une demande Yousign lu : {resultat.statut}")
    def lire_statut(self, demande_id):
        """Statut d'une demande de signature chez Yousign (draft, ongoing, done, declined, expired…), sans aucune
        donnée des signataires. → {'statut': 'REUSSI' | 'ECHEC', 'statut_demande', 'motif'}."""
        if not (_valeur(CLE_API) and _valeur(URL_API)):
            return {'statut': ECHEC, 'statut_demande': None, 'motif': 'CONFIGURATION_INCOMPLETE'}
        try:
            identifiant = uuid.UUID(str(demande_id))  # identifiant Yousign : jamais de texte libre dans l'adresse
        except ValueError:
            return {'statut': ECHEC, 'statut_demande': None, 'motif': 'IDENTIFIANT_INVALIDE'}
        try:
            with self._appeler(CHEMIN_DEMANDE.format(identifiant)) as reponse:
                corps = reponse.read()
        except (URLError, TimeoutError, OSError, ValueError) as e:
            return {'statut': ECHEC, 'statut_demande': None, 'motif': _motif(e)}
        try:
            statut = json.loads(corps).get('status')
        except (ValueError, AttributeError):
            statut = None
        if not isinstance(statut, str):
            return {'statut': ECHEC, 'statut_demande': None, 'motif': 'REPONSE_INVALIDE'}
        return {'statut': REUSSI, 'statut_demande': statut, 'motif': None}


client_yousign = ClientYousign()
