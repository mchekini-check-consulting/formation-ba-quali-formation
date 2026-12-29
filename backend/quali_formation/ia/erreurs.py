"""SCRUM-307 : erreurs du service IA. Les deux s'affichent avec le même message (RG7, RG-IA8) et donnent un 503
IA_INDISPONIBLE côté API ; `motif` (DELAI, HTTP_xxx, RESEAU, REPONSE_INVALIDE, DESACTIVEE, CONFIGURATION) sert au
journal, jamais à l'écran."""

from quali_formation.services import ErreurMetier

MESSAGE_INDISPONIBLE = "L'IA n'est pas disponible pour le moment, réessayez plus tard."
CODE_INDISPONIBLE = 'IA_INDISPONIBLE'

DELAI = 'DELAI'
RESEAU = 'RESEAU'
REPONSE_INVALIDE = 'REPONSE_INVALIDE'
DESACTIVEE = 'DESACTIVEE'
CONFIGURATION = 'CONFIGURATION'
ECHEC = 'ECHEC'


class IaIndisponible(ErreurMetier):
    """Pas de clé, IA désactivée pour l'organisme, délai dépassé, erreur réseau ou HTTP du fournisseur."""

    def __init__(self, motif):
        super().__init__(CODE_INDISPONIBLE, MESSAGE_INDISPONIBLE, 503)
        self.motif = motif
        self.statut = ECHEC
        self.fournisseur = None  # renseigné par le service, pour le journal
        self.duree_ms = None


class IaReponseInvalide(IaIndisponible):
    """Réponse du modèle illisible (pas du JSON) ou incomplète (champ obligatoire absent ou du mauvais type, RG6)."""

    def __init__(self):
        super().__init__(REPONSE_INVALIDE)
