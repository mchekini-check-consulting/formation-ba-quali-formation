"""SCRUM-248 : connexion de l'application à Yousign (signature électronique, sandbox).

Configuration par variables d'environnement, jamais dans le code ni dans Git (backend/.env en local, secrets de la
plateforme sinon) :
  YOUSIGN_API_KEY        clé de l'API, envoyée dans l'en-tête « Authorization: Bearer {clé} »
  YOUSIGN_BASE_URL       adresse de l'API (sandbox : https://api-sandbox.yousign.app/v3)

SCRUM-262 : création d'une demande de signature (creer_demande) : la demande, ses PDF (emplacements de signature
repérés par des ancres « {{s1|signature|…}} » dans le texte), ses signataires, puis l'activation (Yousign envoie
les e-mails). Pas de webhook (décision du 03/12/2026, RG-S22, RG-S24) : le statut d'une demande de signature est lu en
interrogeant Yousign (lire_statut) ; la vérification automatique toutes les 5 minutes viendra avec une autre US.

Logs : jamais la clé, ni rien de personnel (la réponse de Yousign nomme les signataires : seul le statut est gardé). Au démarrage, une variable manquante est écrite en error (son nom seulement) ; l'application
démarre quand même. Test de connexion : identifiant de l'utilisateur, statut et motif d'échec.
"""

import json
import logging
import os
import uuid
from datetime import timedelta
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

# SCRUM-262 : envoi (une demande peut contenir plusieurs PDF : RG-S17), délai plus long que la lecture
CHEMIN_DEMANDES = '/signature_requests'
DELAI_ENVOI_SECONDES = 30
# RG-S18 : vérification du signataire -> mode d'authentification Yousign
MODES_VERIFICATION = {'email': 'otp_email', 'sms': 'otp_sms', 'aucune': 'no_otp'}
RELANCES_MAX = 5

REUSSI = 'REUSSI'
ECHEC = 'ECHEC'
CONFIGURATION_INCOMPLETE = 'CONFIGURATION_INCOMPLETE'
REPONSE_INVALIDE = 'REPONSE_INVALIDE'
TYPE_JSON = 'application/json'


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


class YousignIndisponible(Exception):
    """SCRUM-262 : la demande n'a pas pu être créée chez Yousign ; `motif` sans donnée personnelle ni adresse."""

    def __init__(self, motif):
        super().__init__(motif)
        self.motif = motif


def telephone_international(numero):
    """Numéro français à 10 chiffres (06…) au format attendu par Yousign (+336…) ; vide si absent."""
    chiffres = ''.join(c for c in str(numero or '') if c.isdigit())
    return f'+33{chiffres[1:]}' if len(chiffres) == 10 and chiffres.startswith('0') else ''


def _multipart(champs, fichier):
    """Corps « multipart/form-data » (champs texte puis un fichier) et son type de contenu."""
    limite = uuid.uuid4().hex
    fin_ligne = '\r\n'
    morceaux = []
    for nom, valeur in champs.items():
        morceaux.append(f'--{limite}{fin_ligne}Content-Disposition: form-data; name="{nom}"{fin_ligne}{fin_ligne}'
                        f'{valeur}{fin_ligne}'.encode())
    nom_champ, nom_fichier, contenu, type_fichier = fichier
    entete = (f'--{limite}{fin_ligne}Content-Disposition: form-data; name="{nom_champ}"; filename="{nom_fichier}"'
              f'{fin_ligne}Content-Type: {type_fichier}{fin_ligne}{fin_ligne}')
    morceaux.append(entete.encode() + contenu + fin_ligne.encode())
    morceaux.append(f'--{limite}--{fin_ligne}'.encode())
    return b''.join(morceaux), f'multipart/form-data; boundary={limite}'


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
            return {'statut': ECHEC, 'motif': CONFIGURATION_INCOMPLETE, 'date': date}
        try:
            with self._appeler(CHEMIN_TEST):
                pass
        except (URLError, TimeoutError, OSError, ValueError) as e:
            return {'statut': ECHEC, 'motif': _motif(e), 'date': date}
        return {'statut': REUSSI, 'motif': None, 'date': date}


    @staticmethod
    def _en_tetes():
        """En-têtes de chaque appel : la clé (jamais journalisée) et le format JSON."""
        return {'Authorization': f'Bearer {_valeur(CLE_API)}', 'Accept': TYPE_JSON, 'User-Agent': 'quali-formation'}

    def _appeler(self, chemin):
        requete = Request(f"{_valeur(URL_API).rstrip('/')}{chemin}", headers=self._en_tetes())
        return self._ouvrir(requete, timeout=DELAI_SECONDES)

    @log_metier("service", champs=["resultat.statut", "resultat.statut_demande", "resultat.motif"],
                message="Statut d'une demande Yousign lu : {resultat.statut}")
    def lire_statut(self, demande_id):
        """Statut d'une demande de signature chez Yousign (draft, ongoing, done, declined, expired…), sans aucune
        donnée des signataires. → {'statut': 'REUSSI' | 'ECHEC', 'statut_demande', 'motif'}."""
        if not (_valeur(CLE_API) and _valeur(URL_API)):
            return {'statut': ECHEC, 'statut_demande': None, 'motif': CONFIGURATION_INCOMPLETE}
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
            return {'statut': ECHEC, 'statut_demande': None, 'motif': REPONSE_INVALIDE}
        return {'statut': REUSSI, 'statut_demande': statut, 'motif': None}


    def _requete(self, methode, chemin, corps=None, type_contenu=TYPE_JSON):
        """Appel authentifié qui renvoie la réponse JSON ; YousignIndisponible (motif) si l'appel échoue."""
        en_tetes = self._en_tetes()
        if corps is not None:
            en_tetes['Content-Type'] = type_contenu
        requete = Request(f"{_valeur(URL_API).rstrip('/')}{chemin}", data=corps, headers=en_tetes, method=methode)
        try:
            with self._ouvrir(requete, timeout=DELAI_ENVOI_SECONDES) as reponse:
                contenu = reponse.read()
        except (URLError, TimeoutError, OSError, ValueError) as e:
            raise YousignIndisponible(_motif(e)) from None
        try:
            return json.loads(contenu) if contenu else {}
        except ValueError:
            raise YousignIndisponible(REPONSE_INVALIDE) from None

    def _json(self, chemin, donnees):
        return self._requete('POST', chemin, json.dumps(donnees).encode())

    def creer_demande(self, nom, documents, signataires, reglages):
        """SCRUM-262 : crée et envoie une demande de signature. `documents` : [(nom du fichier, PDF)] ; `signataires` :
        [{prenom, nom, email, telephone}] dans l'ordre des ancres s1, s2… ; `reglages` : ordre, verification,
        expiration_jours, relance_jours (RG-S18). → identifiant Yousign de la demande ; YousignIndisponible sinon.
        Rien n'est journalisé ici (noms et e-mails des signataires) : le service journalise le résultat."""
        if not (_valeur(CLE_API) and _valeur(URL_API)):
            raise YousignIndisponible(CONFIGURATION_INCOMPLETE)
        demande = {'name': nom[:255], 'delivery_mode': 'email', 'timezone': 'Europe/Paris',
                   'ordered_signers': reglages['ordre'] == 'ordonne',
                   'expiration_date': (timezone.localdate() + timedelta(days=reglages['expiration_jours'])).isoformat()}
        if reglages['relance_jours']:
            demande['reminder_settings'] = {'interval_in_days': reglages['relance_jours'], 'max_occurrences': RELANCES_MAX}
        try:
            identifiant = str(uuid.UUID(str(self._json(CHEMIN_DEMANDES, demande).get('id'))))
        except (ValueError, AttributeError):
            raise YousignIndisponible(REPONSE_INVALIDE) from None
        chemin = f'{CHEMIN_DEMANDES}/{identifiant}'
        for nom_fichier, pdf in documents:
            corps, type_contenu = _multipart({'nature': 'signable_document', 'parse_anchors': 'true'},
                                             ('file', nom_fichier, pdf, 'application/pdf'))
            self._requete('POST', f'{chemin}/documents', corps, type_contenu)
        mode = MODES_VERIFICATION[reglages['verification']]
        for personne in signataires:
            info = {'first_name': personne['prenom'], 'last_name': personne['nom'], 'email': personne['email'],
                    'locale': 'fr'}
            if telephone_international(personne.get('telephone')):
                info['phone_number'] = telephone_international(personne['telephone'])
            self._json(f'{chemin}/signers', {'info': info, 'signature_level': 'electronic_signature',
                                              'signature_authentication_mode': mode})
        self._requete('POST', f'{chemin}/activate')
        return identifiant


client_yousign = ClientYousign()
