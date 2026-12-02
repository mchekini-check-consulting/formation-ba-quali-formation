"""SCRUM-248 : connexion de l'application à Yousign (signature électronique, sandbox).

Configuration par variables d'environnement, jamais dans le code ni dans Git (backend/.env en local, secrets de la
plateforme sinon) :
  YOUSIGN_API_KEY        clé de l'API, envoyée dans l'en-tête « Authorization: Bearer {clé} »
  YOUSIGN_BASE_URL       adresse de l'API (sandbox : https://api-sandbox.yousign.app/v3)

Pas de webhook (décision métier) : les statuts des signatures seront lus plus tard en interrogeant Yousign.

Logs : jamais la clé. Au démarrage, une variable manquante est écrite en error (son nom seulement) ; l'application
démarre quand même. Test de connexion : identifiant de l'utilisateur, statut et motif d'échec.
"""

import logging
import os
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
        requete = Request(f"{_valeur(URL_API).rstrip('/')}{CHEMIN_TEST}", headers={
            'Authorization': f'Bearer {_valeur(CLE_API)}', 'Accept': 'application/json', 'User-Agent': 'quali-formation'})
        try:
            with self._ouvrir(requete, timeout=DELAI_SECONDES):
                pass
        except (URLError, TimeoutError, OSError, ValueError) as e:
            return {'statut': ECHEC, 'motif': _motif(e), 'date': date}
        return {'statut': REUSSI, 'motif': None, 'date': date}


client_yousign = ClientYousign()
