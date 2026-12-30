"""SCRUM-307 : service IA, seul point d'appel au modèle d'IA (RG1). Les fonctions IA (SCRUM-308 à 314) appellent
service_ia.generer(...) sans connaître le fournisseur (RG3) :
  a. IA désactivée pour l'organisme (Organisme.ia_active, RG9) -> IaIndisponible ;
  b. anonymisation (RG5) : prénoms et noms des personnes de l'organisme remplacés par « [personne] » dans `contenu` ;
  c. appel du fournisseur actif, 60 secondes au plus (RG7) ;
  d. vérification de la réponse (RG6) : champs obligatoires du `schema` présents et du bon type, sinon
     IaReponseInvalide ;
  e. le dict vérifié est renvoyé ; rien n'est enregistré ici (l'utilisateur valide ensuite, RG-IA1).

`schema` : sous-ensemble de JSON Schema, {"type": "object", "required": [...], "properties": {champ: {"type":
"string" | "integer" | "number" | "boolean" | "array" | "object", "items": {...}, ...}}}, vérifié à tous les niveaux.

Journal (RG8) : organisme, utilisateur, fonction, fournisseur, durée, REUSSI ou ECHEC et motif ; jamais `consignes`,
`contenu`, la réponse ni la clé."""

import re
import time
import unicodedata

from quali_formation.ia import fournisseurs
from quali_formation.ia.erreurs import DESACTIVEE, IaIndisponible, IaReponseInvalide
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Apprenant, Entreprise, Formateur, Utilisateur

DELAI_SECONDES = 60
REMPLACEMENT = '[personne]'
NOM_SEUL_MIN = 3  # un nom seul n'est remplacé qu'à partir de 3 lettres (« Le », « Ba »… restent : voir RG5)
REUSSI = 'REUSSI'

_TYPES = {'string': str, 'integer': int, 'number': (int, float), 'boolean': bool, 'array': list, 'object': dict}


def _sans_accent(caractere):
    """Un caractère en minuscule et sans accent, toujours un seul caractère (les positions du texte restent les mêmes)."""
    lettres = ''.join(c for c in unicodedata.normalize('NFD', caractere) if not unicodedata.combining(c)).lower()
    return lettres if len(lettres) == 1 else caractere.lower()[:1] or caractere


def _normaliser(texte):
    return ''.join(_sans_accent(c) for c in texte)


def _mots(texte):
    return _normaliser(texte).split()


def _motif_personne(mots):
    return r'\s+'.join(re.escape(m) for m in mots)


def _motifs(personnes):
    """Formes à remplacer : « Prénom Nom », « Nom Prénom » et le nom seul s'il fait au moins 3 lettres ; les plus
    longues d'abord (« Paul Martin » avant « Martin »)."""
    formes = set()
    for prenom, nom in personnes:
        prenoms, noms = _mots(prenom or ''), _mots(nom or '')
        if prenoms and noms:
            formes.add(_motif_personne(prenoms + noms))
            formes.add(_motif_personne(noms + prenoms))
        if noms and len(' '.join(noms)) >= NOM_SEUL_MIN:
            formes.add(_motif_personne(noms))
    return sorted(formes, key=len, reverse=True)


def anonymiser(texte, personnes):
    """RG5 : `texte` avec les personnes remplacées par « [personne] », sans tenir compte des majuscules ni des accents."""
    motifs = _motifs(personnes)
    if not texte or not motifs:
        return texte or ''
    expression = re.compile(r'(?<!\w)(?:' + '|'.join(motifs) + r')(?!\w)')
    morceaux, position = [], 0
    for trouve in expression.finditer(_normaliser(texte)):
        morceaux.append(texte[position:trouve.start()])
        morceaux.append(REMPLACEMENT)
        position = trouve.end()
    return ''.join(morceaux) + texte[position:]


def _personne_libre(texte):
    """Nom écrit d'un bloc dans les Paramètres (« Marie Dupont ») -> (prénom, nom) ; une adresse e-mail est ignorée."""
    mots = (texte or '').split()
    if not mots or '@' in texte:
        return None
    return (mots[0], ' '.join(mots[1:])) if len(mots) > 1 else ('', mots[0])


def personnes_organisme(organisme):
    """(prénom, nom) des personnes connues de l'organisme, et seulement de lui : apprenants, formateurs, comptes,
    interlocuteurs de ses entreprises clientes et contacts de ses Paramètres (représentant, référents)."""
    personnes = [*Apprenant.objects.filter(organisme=organisme).values_list('prenom', 'nom'),
                 *Formateur.objects.filter(organisme=organisme).values_list('prenom', 'nom'),
                 *Utilisateur.objects.filter(organisme=organisme).values_list('prenom', 'nom'),
                 *Entreprise.objects.filter(organisme=organisme).values_list('interlocuteur_prenom', 'interlocuteur_nom')]
    for champ in ('representant_legal', 'referent_handicap', 'contact_stagiaires', 'contact_assistance_technique'):
        personne = _personne_libre(getattr(organisme, champ))
        if personne:
            personnes.append(personne)
    return [p for p in personnes if any(p)]


def conforme(valeur, schema):
    """RG6 : `valeur` du type attendu par `schema`, champs obligatoires présents (à tous les niveaux)."""
    attendu = _TYPES.get(schema.get('type')) if isinstance(schema, dict) else None
    if attendu is None:
        return True
    if not isinstance(valeur, attendu) or (isinstance(valeur, bool) and schema['type'] in ('integer', 'number')):
        return False
    if isinstance(valeur, list):
        return all(conforme(element, schema.get('items')) for element in valeur)
    if isinstance(valeur, dict):
        proprietes = schema.get('properties', {})
        return (all(champ in valeur for champ in schema.get('required', []))
                and all(conforme(valeur[champ], sous) for champ, sous in proprietes.items() if champ in valeur))
    return True


class ServiceIA:
    def generer(self, organisme, utilisateur, fonction, consignes, contenu, schema, personnes=None, max_tokens=None):
        """Réponse vérifiée du modèle (dict) ; IaIndisponible ou IaReponseInvalide sinon (503 IA_INDISPONIBLE).
        `personnes` : (prénom, nom) à retirer du contenu ; par défaut, celles de l'organisme. `max_tokens` : longueur
        de réponse pour les plus grosses réponses (SCRUM-315, 8192 au plus)."""
        return self._appeler(organisme, utilisateur, fonction, consignes, contenu, schema, personnes, max_tokens)['donnees']

    @log_metier("service", champs=["organisme.id", "utilisateur.id", "fonction", "resultat.fournisseur",
                                   "resultat.statut", "resultat.duree_ms", "erreur.fournisseur", "erreur.statut",
                                   "erreur.motif", "erreur.duree_ms"],
                message="Appel IA {fonction} : {resultat.statut}",
                message_echec="Appel IA {fonction} : {erreur.statut} {erreur.motif}")
    def _appeler(self, organisme, utilisateur, fonction, consignes, contenu, schema, personnes, max_tokens=None):
        debut = time.monotonic()
        modele = None
        try:
            if not organisme.ia_active:
                raise IaIndisponible(DESACTIVEE)
            modele = fournisseurs.fournisseur_actif()
            texte = anonymiser(contenu, personnes_organisme(organisme) if personnes is None else personnes)
            donnees = modele.generer(consignes, texte, schema, DELAI_SECONDES, max_tokens)
            if not conforme(donnees, schema):
                raise IaReponseInvalide()
        except IaIndisponible as e:
            e.fournisseur = getattr(modele, 'nom', None) or fournisseurs.nom_actif()
            e.duree_ms = round((time.monotonic() - debut) * 1000)
            raise
        return {'statut': REUSSI, 'fournisseur': modele.nom, 'duree_ms': round((time.monotonic() - debut) * 1000),
                'donnees': donnees}

    def tester(self, organisme, utilisateur):
        """POST /ia/test/ : demande fixe sans donnée personnelle, pour vérifier la clé et l'adresse de chaque
        environnement. -> {fournisseur, duree_ms, statut, motif}."""
        try:
            compte_rendu = self._appeler(organisme, utilisateur, 'test', 'Réponds {"ok": true}.', 'Test de connexion.',
                                         SCHEMA_TEST, [])
        except IaIndisponible as e:
            return {'fournisseur': e.fournisseur, 'duree_ms': e.duree_ms, 'statut': e.statut, 'motif': e.motif}
        return {'fournisseur': compte_rendu['fournisseur'], 'duree_ms': compte_rendu['duree_ms'],
                'statut': compte_rendu['statut'], 'motif': None}


SCHEMA_TEST = {'type': 'object', 'required': ['ok'], 'properties': {'ok': {'type': 'boolean'}}}

service_ia = ServiceIA()
