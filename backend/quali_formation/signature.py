"""SCRUM-249 « Ajouter la signature en bas d'un modèle dans la Bibliothèque » : réglages de la signature électronique
d'un document type, enregistrés avec le modèle dans le champ `signature` (null si le modèle n'a pas de signature) :

    {"signataires": ["entreprise", "organisme"], "ordre": "libre", "verification": "email",
     "expiration_jours": 14, "relance_jours": 3}

Les zones de signature elles-mêmes sont dans le contenu du document (bloc protégé en bas, ajouté par l'éditeur).
Pas d'envoi en signature ici (autre US).
"""

# RG-S16 : signataires possibles, dans l'ordre des cases de la carte
SIGNATAIRES = ('entreprise', 'apprenant', 'formateur', 'organisme')
# RG-S01 : documents à signer : convention, contrat, contrat de sous-traitance, attestation de fin de formation,
# certificat. L'attestation d'assiduité est reportée (décision du 04/12/2026)
SIGNABLES = ('CONVENTION', 'CONTRAT', 'CONTRAT_SOUS_TRAITANCE', 'ATTESTATION', 'CERTIFICAT')
ORDRES = ('libre', 'ordonne')  # RG-S16 : « Peu importe l'ordre » par défaut
VERIFICATIONS = ('email', 'sms', 'aucune')  # RG-S18 ; RG-S20 : « aucune » = preuve plus faible
EXPIRATIONS = (7, 14, 30)
RELANCES = (2, 3, 0)
CHAMPS = ('signataires', 'ordre', 'verification', 'expiration_jours', 'relance_jours')


class SignatureRefusee(ValueError):
    """Réglages refusés (400) : `code` et message pour l'écran."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def signable(type_modele):
    return str(type_modele).upper() in SIGNABLES


def _choix(valeur, autorises):
    # bool est un int en Python : True ne doit pas passer pour 1
    return not isinstance(valeur, bool) and valeur in autorises


def controler(type_modele, signature):
    """La signature à enregistrer ou None. SCRUM-249 (compléments) : `signataires` est une liste ORDONNÉE (« Qui signe
    en premier ? », numéros des zones) : gardée telle quelle, seuls les doublons sont retirés.
    Lève SignatureRefusee : document qui ne se signe pas, aucun signataire, valeur non autorisée."""
    if signature is None:
        return None
    if not signable(type_modele):
        raise SignatureRefusee('DOCUMENT_NON_SIGNABLE', 'Ce document ne se signe pas : pas de signature électronique.')
    return controler_reglages(signature)


def controler_reglages(signature):
    """RG-M32 : mêmes contrôles des réglages, sans liste de documents : document créé pour une formation avec « Ce
    document doit être signé » (il n'a pas de type de document). None si pas de signature."""
    if signature is None:
        return None
    if not isinstance(signature, dict) or set(signature) != set(CHAMPS):
        raise SignatureRefusee('SIGNATURE_INVALIDE', 'Les réglages de la signature sont incomplets.')
    signataires = signature['signataires']
    if not isinstance(signataires, list) or not all(isinstance(s, str) and s in SIGNATAIRES for s in signataires):
        raise SignatureRefusee('SIGNATURE_INVALIDE', 'Signataire non autorisé.')
    if not signataires:
        raise SignatureRefusee('SIGNATURE_SANS_SIGNATAIRE', 'Gardez au moins une personne qui signe.')
    reglages = (('ordre', ORDRES), ('verification', VERIFICATIONS), ('expiration_jours', EXPIRATIONS),
                ('relance_jours', RELANCES))
    if not all(_choix(signature[champ], autorises) for champ, autorises in reglages):
        raise SignatureRefusee('SIGNATURE_INVALIDE', 'Réglage de signature non autorisé.')
    return {**{champ: signature[champ] for champ in CHAMPS},
            'signataires': list(dict.fromkeys(signataires))}
