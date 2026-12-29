"""SCRUM-307 : fournisseurs du modèle d'IA, interchangeables (RG3). Un seul réglage, IA_FOURNISSEUR, choisit le
fournisseur : les fonctions IA passent par ServiceIA (service.py) et n'importent jamais un fournisseur directement.

Configuration par variables d'environnement, jamais dans le code ni dans Git (backend/.env en local, Secret « ia » de
la plateforme sinon, RG4) :
  IA_FOURNISSEUR     mistral (défaut), bedrock (comparaison) ou faux (tests, aucun appel réseau)
  IA_MODELE          modèle Mistral (défaut : mistral-medium-latest)
  MISTRAL_API_KEY    clé Mistral, une par environnement ; une clé exposée est régénérée
  MISTRAL_BASE_URL   https://api.eu.mistral.ai/v1 par défaut ; toute autre adresse est refusée (RG2 : jamais
                     l'adresse américaine)
  BEDROCK_API_KEY, BEDROCK_REGION (eu-west-3 Paris ou eu-central-1 Francfort), BEDROCK_MODELE : Claude via Amazon
                     Bedrock, pour le test de comparaison

Chaque fournisseur : generer(consignes, contenu, schema, delai) -> dict (la réponse JSON du modèle, vérifiée ensuite
par le service). Échec : IaIndisponible (motif) ou IaReponseInvalide. Rien n'est journalisé ici (ni la clé, ni le
texte) : le service journalise le résultat. Au démarrage (apps.py), une configuration incomplète est écrite en error
(nom de la variable seulement) ; l'application démarre quand même et les fonctions IA répondent « indisponible »."""

import json
import logging
import os
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

from quali_formation.ia.erreurs import (
    CONFIGURATION,
    DELAI,
    RESEAU,
    IaIndisponible,
    IaReponseInvalide,
)

logger = logging.getLogger("quali_formation.metier")

FOURNISSEUR = 'IA_FOURNISSEUR'
MODELE = 'IA_MODELE'
MISTRAL_CLE = 'MISTRAL_API_KEY'
MISTRAL_URL = 'MISTRAL_BASE_URL'
BEDROCK_CLE = 'BEDROCK_API_KEY'
BEDROCK_REGION = 'BEDROCK_REGION'
BEDROCK_MODELE = 'BEDROCK_MODELE'

MISTRAL = 'mistral'
BEDROCK = 'bedrock'
FAUX = 'faux'

MISTRAL_URL_DEFAUT = 'https://api.eu.mistral.ai/v1'
MISTRAL_HOTE = 'api.eu.mistral.ai'  # RG2 : seule adresse acceptée (traitement en Europe)
MISTRAL_MODELE_DEFAUT = 'mistral-medium-latest'
BEDROCK_REGIONS = ('eu-west-3', 'eu-central-1')  # Paris, Francfort
BEDROCK_MODELE_DEFAUT = 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0'
TEMPERATURE = 0.2
MAX_TOKENS = 4096
TYPE_JSON = 'application/json'


def _valeur(nom, defaut=''):
    return os.environ.get(nom, '').strip() or defaut


def nom_actif():
    return _valeur(FOURNISSEUR, MISTRAL).lower()


def _consigne_json(consignes, schema):
    """Consignes système : celles de la fonction IA, puis le format attendu (le modèle répond en JSON seulement)."""
    return (f"{consignes}\n\nRéponds uniquement par un objet JSON valide, sans texte autour, qui respecte ce schéma :\n"
            f"{json.dumps(schema, ensure_ascii=False)}")


def _lire_json(texte):
    """Objet JSON de la réponse du modèle ; IaReponseInvalide si ce n'en est pas un. Un bloc « ```json … ``` » est
    accepté (Claude l'ajoute parfois)."""
    texte = (texte or '').strip()
    if texte.startswith('```'):
        texte = texte.strip('`').removeprefix('json').strip()
    try:
        donnees = json.loads(texte)
    except (TypeError, ValueError):
        raise IaReponseInvalide() from None
    if not isinstance(donnees, dict):
        raise IaReponseInvalide()
    return donnees


def _motif(erreur):
    """Motif d'échec de l'appel (jamais le message, qui peut contenir l'adresse ou un extrait de la réponse)."""
    if isinstance(erreur, HTTPError):
        return f'HTTP_{erreur.code}'
    if isinstance(erreur, TimeoutError) or isinstance(getattr(erreur, 'reason', None), TimeoutError):
        return DELAI
    return RESEAU


class Fournisseur:
    """Interface commune : une seule méthode. `nom` sert au journal."""

    nom = ''

    def generer(self, consignes: str, contenu: str, schema: dict, delai: int) -> dict:
        raise NotImplementedError

    def _poster(self, ouvrir, url, en_tetes, corps, delai):
        """POST JSON ; corps de la réponse décodé, IaIndisponible (motif) si l'appel échoue."""
        requete = Request(url, data=json.dumps(corps).encode(), method='POST',
                          headers={**en_tetes, 'Content-Type': TYPE_JSON, 'Accept': TYPE_JSON,
                                   'User-Agent': 'quali-formation'})
        try:
            with (ouvrir or urlopen)(requete, timeout=delai) as reponse:
                brut = reponse.read()
        except (URLError, TimeoutError, OSError, ValueError) as e:
            raise IaIndisponible(_motif(e)) from None
        try:
            return json.loads(brut)
        except ValueError:
            raise IaReponseInvalide() from None


def adresse_mistral():
    """Adresse de l'API Mistral si elle est européenne ; None sinon (RG2 : l'adresse américaine est refusée)."""
    url = _valeur(MISTRAL_URL, MISTRAL_URL_DEFAUT).rstrip('/')
    adresse = urlparse(url)
    return url if adresse.scheme == 'https' and adresse.hostname == MISTRAL_HOTE else None


class FournisseurMistral(Fournisseur):
    nom = MISTRAL

    def __init__(self, ouvrir=None):
        self._ouvrir = ouvrir  # remplacé dans les tests : aucun appel réseau

    def generer(self, consignes, contenu, schema, delai):
        url, cle = adresse_mistral(), _valeur(MISTRAL_CLE)
        if not (url and cle):
            raise IaIndisponible(CONFIGURATION)
        corps = {
            'model': _valeur(MODELE, MISTRAL_MODELE_DEFAUT),
            'messages': [{'role': 'system', 'content': _consigne_json(consignes, schema)},
                         {'role': 'user', 'content': contenu}],
            'response_format': {'type': 'json_object'},
            'temperature': TEMPERATURE,
        }
        reponse = self._poster(self._ouvrir, f'{url}/chat/completions', {'Authorization': f'Bearer {cle}'}, corps, delai)
        try:
            texte = reponse['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError):
            raise IaReponseInvalide() from None
        return _lire_json(texte)


class FournisseurBedrock(Fournisseur):
    """Claude via Amazon Bedrock, région Europe, API Messages (InvokeModel, clé d'API Bedrock en « Bearer »)."""

    nom = BEDROCK

    def __init__(self, ouvrir=None):
        self._ouvrir = ouvrir

    def generer(self, consignes, contenu, schema, delai):
        cle, region = _valeur(BEDROCK_CLE), _valeur(BEDROCK_REGION)
        if not cle or region not in BEDROCK_REGIONS:
            raise IaIndisponible(CONFIGURATION)
        modele = quote(_valeur(BEDROCK_MODELE, BEDROCK_MODELE_DEFAUT), safe='')
        corps = {
            'anthropic_version': 'bedrock-2023-05-31',
            'max_tokens': MAX_TOKENS,
            'temperature': TEMPERATURE,
            'system': _consigne_json(consignes, schema),
            'messages': [{'role': 'user', 'content': contenu}],
        }
        url = f'https://bedrock-runtime.{region}.amazonaws.com/model/{modele}/invoke'
        reponse = self._poster(self._ouvrir, url, {'Authorization': f'Bearer {cle}'}, corps, delai)
        try:
            texte = ''.join(bloc['text'] for bloc in reponse['content'] if bloc.get('type') == 'text')
        except (KeyError, TypeError, AttributeError):
            raise IaReponseInvalide() from None
        return _lire_json(texte)


def exemple_du_schema(schema):
    """Valeur conforme au schéma (chaîne « Texte proposé », listes d'un élément…) : réponse du faux fournisseur."""
    type_attendu = schema.get('type') if isinstance(schema, dict) else None
    if type_attendu == 'object':
        return {nom: exemple_du_schema(sous) for nom, sous in schema.get('properties', {}).items()}
    if type_attendu == 'array':
        return [exemple_du_schema(schema.get('items', {}))]
    return {'string': 'Texte proposé', 'integer': 1, 'number': 1, 'boolean': True}.get(type_attendu)


class FournisseurFaux(Fournisseur):
    """Tests et essais sans clé : aucun appel réseau. `reponse` fixe (sinon une réponse conforme au schéma) ou
    `erreur` levée."""

    nom = FAUX

    def __init__(self, reponse=None, erreur=None):
        self.reponse = reponse
        self.erreur = erreur
        self.appels = []

    def generer(self, consignes, contenu, schema, delai):
        self.appels.append({'consignes': consignes, 'contenu': contenu, 'schema': schema, 'delai': delai})
        if self.erreur is not None:
            raise self.erreur
        return self.reponse if self.reponse is not None else exemple_du_schema(schema)


FOURNISSEURS = {MISTRAL: FournisseurMistral, BEDROCK: FournisseurBedrock, FAUX: FournisseurFaux}


def fournisseur(nom):
    """Fournisseur par son nom (commande de comparaison) ; IaIndisponible (CONFIGURATION) s'il est inconnu."""
    classe = FOURNISSEURS.get(nom)
    if classe is None:
        raise IaIndisponible(CONFIGURATION)
    return classe()


def fournisseur_actif():
    """Fournisseur choisi par IA_FOURNISSEUR (lu à chaque appel : un changement de réglage suffit, RG3)."""
    return fournisseur(nom_actif())


def problemes_configuration():
    """Noms des variables manquantes ou refusées pour le fournisseur choisi (jamais leur valeur)."""
    nom = nom_actif()
    if nom == MISTRAL:
        return [v for v, ok in ((MISTRAL_CLE, _valeur(MISTRAL_CLE)), (MISTRAL_URL, adresse_mistral())) if not ok]
    if nom == BEDROCK:
        return [v for v, ok in ((BEDROCK_CLE, _valeur(BEDROCK_CLE)),
                                (BEDROCK_REGION, _valeur(BEDROCK_REGION) in BEDROCK_REGIONS)) if not ok]
    return [] if nom == FAUX else [FOURNISSEUR]


def verifier_configuration():
    """Au démarrage (apps.py) : une erreur claire si la configuration IA est incomplète ou refusée (adresse Mistral
    hors Europe), sans aucune valeur ; ne bloque pas le démarrage."""
    problemes = problemes_configuration()
    if problemes:
        logger.error(f"Configuration IA incomplète ou refusée : variable(s) {', '.join(problemes)} "
                     f"(fournisseur {nom_actif()} ; MISTRAL_BASE_URL : https://{MISTRAL_HOTE} uniquement)", extra={
                         "layer": "service",
                         "class": "ia",
                         "method": "verifier_configuration",
                         "errorCode": "IA_CONFIGURATION_INCOMPLETE",
                         "variables": ', '.join(problemes),
                     })
    return problemes
