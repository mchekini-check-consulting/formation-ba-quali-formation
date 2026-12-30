"""SCRUM-310 « Proposer les séquences du programme reliées aux objectifs avec l'IA » (couche service).
POST /formations/ia/programme/ : à partir des objectifs (dans l'ordre), de la durée et de la modalité de la formation, et
du document ou du texte d'origine s'il y en a un (SCRUM-308), l'IA découpe le programme en séquences reliées aux
objectifs. La réponse est contrôlée ici (on ne fait pas confiance à l'IA) : champs obligatoires des séquences (RG18),
modalité et évaluation parmi les valeurs du logiciel, objectifs existants, durées par demi-heure dont la somme est la
durée de la formation (RG4 : la dernière séquence est ajustée). Rien n'est enregistré : les séquences sont créées à
l'enregistrement de la formation, comme aujourd'hui.

Journal : utilisateur, organisme, référence d'un brouillon déjà enregistré, nombre de séquences proposées, durée de
l'appel ; jamais les objectifs, le texte ni la réponse."""

import json

from quali_formation.formation_ia import (
    _duree,
    _json,
    _reference,
    _texte_propre,
    lire_demande,
)
from quali_formation.ia.erreurs import IaReponseInvalide
from quali_formation.ia.fournisseurs import MAX_TOKENS_MAXI
from quali_formation.ia.service import service_ia
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Formation, Sequence
from quali_formation.objectifs import heures
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.services import DonneesInvalides, _erreur_champ

FONCTION = 'programme_proposition'
SEQUENCES_MAX = 20
# Évaluation d'une séquence : mêmes libellés que l'écran (SEQ_EVAL de frontend/src/formations/catalogue.js)
EVALUATIONS = ('Quiz', 'Exercice', 'Cas pratique', 'Mise en situation', 'Pas d’évaluation pour cette séquence')
MODALITES = tuple(Sequence.Modalite.values)
PAS_HEURES = 0.5

CONSIGNES = f"""Tu aides un organisme de formation français à écrire le programme d'une formation (Qualiopi).
Découpe la formation en séquences cohérentes, dans l'ordre du déroulé. Règles :
- Français simple et professionnel.
- Chaque séquence est reliée à au moins un objectif, par son numéro (1 pour le premier objectif), dans "objectifs".
- Chaque objectif est travaillé dans au moins une séquence.
- Durées en heures, par demi-heure (1, 1.5, 2…), jamais 0 ; leur somme est exactement la durée de la formation.
- "modalite" parmi {json.dumps(MODALITES)}, adaptée à la modalité de la formation.
- "contenu" : les notions traitées ; "methodes_activites" : comment on les travaille ; "supports" : facultatif.
- "evaluation" parmi {json.dumps(EVALUATIONS, ensure_ascii=False)}, ou "".
- S'il y a un document, reprends son déroulé.
"""

SCHEMA = {
    'type': 'object',
    'required': ['sequences'],
    'properties': {'sequences': {'type': 'array', 'items': {
        'type': 'object',
        'required': ['titre', 'duree_heures', 'modalite', 'contenu', 'methodes_activites', 'objectifs'],
        'properties': {'titre': {'type': 'string'}, 'duree_heures': {'type': 'number'}, 'modalite': {'type': 'string'},
                       'contenu': {'type': 'string'}, 'methodes_activites': {'type': 'string'},
                       'supports': {'type': 'string'}, 'evaluation': {'type': 'string'},
                       'objectifs': {'type': 'array', 'items': {'type': 'integer'}}}}}},
}


def modalite_par_defaut(modalite_formation):
    """RG20 : la modalité proposée pour une nouvelle séquence suit celle de la formation."""
    if modalite_formation == Formation.Modalite.DISTANCIEL:
        return Sequence.Modalite.DISTANCIEL_SYNCHRONE.value
    return Sequence.Modalite.PRESENTIEL.value


def _demi_heure(duree):
    return round(duree / PAS_HEURES) * PAS_HEURES


def _sequence(brute, nb_objectifs, modalite_formation):
    """Une séquence de l'IA contrôlée ; None s'il lui manque un champ obligatoire (RG18)."""
    if not isinstance(brute, dict):
        return None
    titre, contenu = _texte_propre(brute.get('titre'))[:255], _texte_propre(brute.get('contenu'))
    methodes, duree = _texte_propre(brute.get('methodes_activites')), _duree(brute.get('duree_heures'))
    if not (titre and contenu and methodes and duree):
        return None
    modalite = brute.get('modalite') if brute.get('modalite') in MODALITES else modalite_par_defaut(modalite_formation)
    numeros = brute.get('objectifs') if isinstance(brute.get('objectifs'), list) else []
    objectifs = sorted({n - 1 for n in numeros if isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= nb_objectifs})
    return {'titre': titre, 'duree_heures': max(_demi_heure(duree), PAS_HEURES), 'modalite': modalite, 'contenu': contenu,
            'methodes_activites': methodes, 'supports': _texte_propre(brute.get('supports')),
            'evaluation': brute.get('evaluation') if brute.get('evaluation') in EVALUATIONS else '', 'objectifs': objectifs}


def controler(reponse, nb_objectifs, duree_formation, modalite_formation):
    """Séquences retenues ; RG4 : la dernière est ajustée pour que la somme soit la durée de la formation.
    IaReponseInvalide si aucune séquence n'est utilisable ou si l'ajustement est impossible."""
    sequences = [s for s in (_sequence(b, nb_objectifs, modalite_formation) for b in (reponse.get('sequences') or [])[:SEQUENCES_MAX]) if s]
    if not sequences:
        raise IaReponseInvalide()
    autres = sum(s['duree_heures'] for s in sequences[:-1])
    derniere = round(duree_formation - autres, 2)
    if derniere <= 0:
        raise IaReponseInvalide()
    sequences[-1]['duree_heures'] = derniere
    return sequences


def generer(organisme, utilisateur, objectifs, duree, modalite, document=''):
    """Séquences proposées par l'IA (contrôlées) ; IaIndisponible ou IaReponseInvalide sinon."""
    liste = '\n'.join(f'{i}. {o}' for i, o in enumerate(objectifs, start=1))
    contenu = (f"Objectifs (numérotés) :\n{liste}\n\nDurée de la formation : {heures(duree)} h\nModalité de la formation : {modalite}"
               + (f"\n\nDocument d'origine :\n{document}" if document else ''))
    reponse = service_ia.generer(organisme, utilisateur, FONCTION, CONSIGNES, contenu, SCHEMA, max_tokens=MAX_TOKENS_MAXI)
    return controler(reponse, len(objectifs), duree, modalite)


def lire_entree(donnees):
    """Objectifs (liste ordonnée, en JSON dans un formulaire multipart), durée et modalité ; 400 sinon."""
    objectifs = [str(o).strip()[:500] for o in _json(donnees.get('objectifs'), list) if str(o).strip()]
    if not objectifs:
        raise DonneesInvalides([_erreur_champ('objectifs', 'OBJECTIFS_REQUIS', "Saisissez d'abord les objectifs")])
    duree = _duree(donnees.get('duree_heures'))
    if not duree:
        raise DonneesInvalides([_erreur_champ('duree_heures', 'DUREE_REQUISE', "Indiquez d'abord la durée de la formation")])
    modalite = donnees.get('modalite') if donnees.get('modalite') in Formation.Modalite.values else Formation.Modalite.PRESENTIEL
    return objectifs, duree, modalite


def lire_document(fichier, texte):
    """Document ou texte d'origine (SCRUM-308), facultatif : mêmes contrôles qu'à la proposition des blocs."""
    if fichier is None and not str(texte or '').strip():
        return ''
    return lire_demande(fichier, texte)[3]


class ProgrammeIaService:
    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "resultat.reference",
                                   "resultat.nb_sequences", "erreur.champs"],
                message="Programme proposé par l'IA : {resultat.nb_sequences} séquences")
    def proposer(self, utilisateur, fichier, texte, donnees):
        """POST /formations/ia/programme/ -> {sequences: [...]} ; 403 si le compte n'est pas gestionnaire, 400 (sans
        objectif, sans durée, document refusé), 503 IA_INDISPONIBLE. Rien n'est enregistré."""
        organisme = centre_du_gestionnaire(utilisateur)
        objectifs, duree, modalite = lire_entree(donnees)
        sequences = generer(organisme, utilisateur, objectifs, duree, modalite, lire_document(fichier, texte))
        return {'sequences': sequences, 'nb_sequences': len(sequences), 'reference': _reference(utilisateur, donnees)}


programme_ia_service = ProgrammeIaService()
