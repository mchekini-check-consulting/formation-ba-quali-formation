"""Complément SCRUM-208 : vérification de l'adresse e-mail saisie à la création d'une fiche (apprenant, formateur,
entreprise et son interlocuteur) et dans « Corriger l'adresse » ; adresses réservées de recette (dev et qualif).

Le domaine (après « @ ») est demandé à l'annuaire d'Internet (DNS) : un serveur de courrier déclaré (MX), ou à défaut
une adresse du domaine (A/AAAA), suffit. Domaine inexistant ou « ne reçoit aucun e-mail » (MX nul, RFC 7505) :
enregistrement bloqué. Pas de réponse (réseau) : accepté. Faute de frappe probable sur un domaine courant : suggestion,
sans bloquer. Aucun e-mail n'est envoyé à la personne.
"""

import re

import dns.exception
import dns.name
import dns.resolver
from django.conf import settings

DELAI_DNS_SECONDES = 3

DOMAINES_COURANTS = (
    'gmail.com', 'outlook.com', 'outlook.fr', 'hotmail.com', 'hotmail.fr', 'live.fr', 'live.com', 'msn.com',
    'yahoo.com', 'yahoo.fr', 'orange.fr', 'wanadoo.fr', 'free.fr', 'sfr.fr', 'neuf.fr', 'laposte.net', 'icloud.com',
    'me.com', 'gmx.fr', 'gmx.com', 'bbox.fr', 'aol.com', 'protonmail.com', 'proton.me',
)

# Recette (RECETTE_EMAILS, dev et qualif) : domaines des données de test, acceptés sans vérification
DOMAINES_TEST = ('exemple.fr', 'exemple.com', 'example.com', 'organisme.fr', 'centre.fr')
DOMAINE_TEST = re.compile(r'(test\d+\.fr|.+\.test)')
# Adresses réservées de recette : échec simulé à l'envoi (aucun e-mail ne part vers elles)
ADRESSE_INTROUVABLE = 'introuvable@echec.test'
ADRESSE_BOITE_PLEINE = 'boite-pleine@echec.test'
ADRESSE_SANS_ADRESSE = 'sans-adresse@echec.test'

OK, INEXISTANT, INCONNU = 'OK', 'INEXISTANT', 'INCONNU'


def message_domaine(domaine):
    return f'Le domaine « {domaine} » n’existe pas. Vérifiez l’adresse.'


def _domaine(email):
    return email.rpartition('@')[2].strip().lower()


def domaine_de_test(domaine):
    """Domaine des données de test, accepté sans vérification (recette seulement)."""
    return settings.RECETTE_EMAILS and (domaine in DOMAINES_TEST or DOMAINE_TEST.fullmatch(domaine) is not None)


def _resoudre(resolveur, domaine, type_enregistrement):
    try:
        return resolveur.resolve(domaine, type_enregistrement)
    except dns.resolver.NoAnswer:
        return None


def etat_domaine(domaine):
    """OK (reçoit des e-mails), INEXISTANT (n'existe pas ou n'en reçoit pas), INCONNU (pas de réponse du réseau)."""
    resolveur = dns.resolver.Resolver()
    resolveur.lifetime = DELAI_DNS_SECONDES
    try:
        mx = _resoudre(resolveur, domaine, 'MX')
        if mx is not None:
            return INEXISTANT if all(r.exchange == dns.name.root for r in mx) else OK
        for type_enregistrement in ('A', 'AAAA'):
            if _resoudre(resolveur, domaine, type_enregistrement) is not None:
                return OK
        return INEXISTANT
    except dns.resolver.NXDOMAIN:
        return INEXISTANT
    except (dns.exception.DNSException, OSError):  # délai dépassé, pas de serveur DNS joignable
        return INCONNU


def probleme_domaine(email):
    """Message qui bloque l'enregistrement (domaine inexistant ou qui ne reçoit pas d'e-mails) ; None sinon (dont
    vérification désactivée, domaine de test en recette, réseau muet)."""
    domaine = _domaine(email)
    if not settings.VERIFICATION_DOMAINE_EMAIL or not domaine or domaine_de_test(domaine):
        return None
    return message_domaine(domaine) if etat_domaine(domaine) == INEXISTANT else None


def _distance(a, b):
    """Nombre de lettres à changer, ajouter, retirer ou inverser (deux voisines) pour passer de a à b."""
    d = [[0] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(len(a) + 1):
        d[i][0] = i
    for j in range(len(b) + 1):
        d[0][j] = j
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            cout = 0 if a[i - 1] == b[j - 1] else 1
            d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cout)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                d[i][j] = min(d[i][j], d[i - 2][j - 2] + 1)
    return d[len(a)][len(b)]


def suggestion(email):
    """« claire@gmail.com » pour « claire@gmial.com » : domaine courant à une ou deux lettres près ; None sinon."""
    local, _, domaine = email.strip().rpartition('@')
    domaine = domaine.lower()
    if not local or not domaine or domaine in DOMAINES_COURANTS:
        return None
    distance, proche = min((_distance(domaine, c), c) for c in DOMAINES_COURANTS)
    return f'{local}@{proche}' if distance <= 2 else None


def verifier(email):
    """POST /emails/verification : {erreur, suggestion} pour l'écran, en quittant le champ."""
    email = (email or '').strip() if isinstance(email, str) else ''
    if '@' not in email:
        return {'erreur': None, 'suggestion': None}
    return {'erreur': probleme_domaine(email), 'suggestion': suggestion(email)}


# ---- Recette de la SCRUM-208 (dev et qualif seulement) ----

def echec_simule(email):
    """INTROUVABLE ou BOITE_PLEINE pour une adresse réservée de recette ; None sinon (et toujours hors recette)."""
    if not settings.RECETTE_EMAILS:
        return None
    return {ADRESSE_INTROUVABLE: 'INTROUVABLE', ADRESSE_BOITE_PLEINE: 'BOITE_PLEINE'}.get(email.lower())


def sans_adresse_simulee(email):
    """Adresse réservée de recette traitée comme une fiche sans adresse (« Aucune adresse e-mail »)."""
    return settings.RECETTE_EMAILS and email.lower() == ADRESSE_SANS_ADRESSE
