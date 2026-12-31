"""SCRUM-311 « Générer un quiz avec l'IA dans la Bibliothèque » (couche service). POST /formulaires/ia/quiz/ : à
partir des objectifs et du programme d'une formation de l'organisme, l'IA propose les questions d'un quiz
d'évaluation des acquis (fin de formation) ou de fin de module (séquences choisies). Pas de positionnement (RG3) : il
se fait avec le questionnaire « Analyse du besoin et positionnement ».

L'IA ne reçoit que l'intitulé, les objectifs (numérotés 1, 2, 3… = A, B, C…) et les séquences (titre, contenu, méthodes,
objectifs reliés) ; les noms des personnes de l'organisme qui y seraient écrits sont retirés par le service IA (RG5 de
SCRUM-307). Sa réponse est contrôlée ici (on ne fait pas confiance à l'IA) : types
demandés, réponses, une seule bonne réponse pour choix unique et vrai / faux (RG5), objectif concerné, nombre de
questions, chaque objectif concerné évalué. Rien n'est enregistré : le quiz est créé par « Enregistrer » (RG9), qui
retire le marqueur `ia` des questions.

Journal : utilisateur, organisme, formation, type, nombre de questions, durée de l'appel ; jamais le contenu."""

from quali_formation.ia.erreurs import IaReponseInvalide
from quali_formation.ia.fournisseurs import MAX_TOKENS_MAXI
from quali_formation.ia.service import service_ia
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Formation
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.services import (
    TYPES_NOTES,
    DonneesInvalides,
    FormationIntrouvable,
    _erreur_champ,
    formations_visibles,
)

FONCTION = 'quiz_proposition'
FIN_FORMATION, FIN_MODULE = 'FIN_FORMATION', 'FIN_MODULE'
NOMBRES = (5, 10, 15)
CHOIX_UNIQUE, CHOIX_MULTIPLE, VRAI_FAUX, ORDRE = 'choix_unique_note', 'choix_multiple_note', 'vrai_faux_note', 'ordre_note'
# « Choix unique et vrai/faux » ou « Tous les types notés » (sans la réponse libre corrigée par le formateur)
TYPES = {'SIMPLES': (CHOIX_UNIQUE, VRAI_FAUX), 'TOUS_NOTES': tuple(t for t in TYPES_NOTES if t != 'texte_long_corrige')}
VRAI_FAUX_OPTIONS = ['Vrai', 'Faux']
OBJECTIF_MAX = 5  # RG56 de SCRUM-239 : l'objectif évalué d'une question va de 1 à 5
TEXTE_MAX = 500
NOMS = {FIN_FORMATION: 'Évaluation des acquis', FIN_MODULE: 'Quiz de fin de module'}
INTRODUCTIONS = {FIN_FORMATION: 'Ce quiz vérifie que vous avez atteint les objectifs de la formation.',
                 FIN_MODULE: 'Ce quiz vérifie que vous avez atteint les objectifs de ce module.'}

CONSIGNES = """Tu rédiges un quiz d'évaluation des acquis, en français simple, pour une formation professionnelle.
Règles :
- Exactement le nombre de questions demandé.
- Chaque question évalue un des objectifs indiqués ("objectif" = son numéro) ; chaque objectif indiqué est évalué par
  au moins une question.
- Pas de question sur une chose absente des objectifs et du programme.
- Une seule bonne réponse claire (sauf "choix_multiple_note" : une ou plusieurs) ; des mauvaises réponses plausibles.
- "bonnes_reponses" : les positions des bonnes réponses dans "options", à partir de 0.
- "vrai_faux_note" : options ["Vrai", "Faux"] ; "ordre_note" : les options dans le bon ordre, "bonnes_reponses" vide.
- Types autorisés : ceux indiqués, et seulement eux.
"""

SCHEMA = {
    'type': 'object',
    'required': ['questions'],
    'properties': {'questions': {'type': 'array', 'items': {
        'type': 'object',
        'required': ['texte', 'type', 'options', 'bonnes_reponses', 'objectif'],
        'properties': {'texte': {'type': 'string'}, 'type': {'type': 'string'},
                       'options': {'type': 'array', 'items': {'type': 'string'}},
                       'bonnes_reponses': {'type': 'array', 'items': {'type': 'integer'}},
                       'objectif': {'type': 'integer'}}}}},
}


def _invalide(champ, code, message):
    return DonneesInvalides([_erreur_champ(champ, code, message)])


def _formation(utilisateur, identifiant):
    """Formation active de l'organisme (404 sinon), avec ses objectifs et ses séquences."""
    formation = (formations_visibles(utilisateur).exclude(statut=Formation.Statut.ARCHIVEE)
                 .prefetch_related('objectifs', 'sequences__liens_objectifs').filter(pk=identifiant).first()
                 if str(identifiant).isdigit() else None)
    if formation is None:
        raise FormationIntrouvable()
    return formation


def lire_demande(utilisateur, donnees):
    """Formation, type, séquences du module, nombre et types de questions ; 400 sinon. -> (formation, type, numéros des
    objectifs concernés, objectifs, séquences envoyées à l'IA, nombre, types)."""
    donnees = donnees if isinstance(donnees, dict) else {}
    formation = _formation(utilisateur, donnees.get('formation'))
    type_quiz, nombre, types = donnees.get('type'), donnees.get('nombre'), TYPES.get(donnees.get('types'))
    if type_quiz not in (FIN_FORMATION, FIN_MODULE):
        raise _invalide('type', 'TYPE_INVALIDE', 'Choisissez « Évaluation des acquis » ou « Quiz de fin de module ».')
    if nombre not in NOMBRES or types is None:
        raise _invalide('nombre', 'NOMBRE_INVALIDE', 'Choisissez 5, 10 ou 15 questions et les types de questions.')
    objectifs = [o.libelle for o in formation.objectifs.all()]
    if not objectifs:
        raise _invalide('formation', 'OBJECTIFS_REQUIS', "Ajoutez d'abord des objectifs à la formation")
    rang = {o.pk: i + 1 for i, o in enumerate(formation.objectifs.all())}
    sequences = [{'id': s.pk, 'titre': s.titre, 'contenu': s.contenu, 'methodes': s.methodes_activites,
                  'objectifs': sorted(rang[lien.objectif_id] for lien in s.liens_objectifs.all())} for s in formation.sequences.all()]
    if type_quiz == FIN_MODULE:
        sequences = _sequences_du_module(sequences, donnees.get('sequences'))
        concernes = sorted({n for s in sequences for n in s['objectifs']})
    else:
        concernes = list(range(1, len(objectifs) + 1))
    if not concernes:
        raise _invalide('sequences', 'OBJECTIFS_REQUIS', 'Les séquences choisies ne sont reliées à aucun objectif.')
    if concernes[-1] > OBJECTIF_MAX:
        raise _invalide('formation', 'TROP_D_OBJECTIFS', 'Un quiz évalue les objectifs 1 à 5 : choisissez un quiz de fin de '
                                                        'module sur les premiers objectifs.')
    return formation, type_quiz, concernes, objectifs, sequences, nombre, types


def _sequences_du_module(sequences, choisies):
    """RG2 : au moins une séquence, toutes de cette formation."""
    ids = {s['id'] for s in sequences}
    choisies = choisies if isinstance(choisies, list) else []
    if not choisies:
        raise _invalide('sequences', 'SEQUENCES_REQUISES', 'Cochez au moins une séquence du module.')
    if not all(isinstance(i, int) and i in ids for i in choisies):
        raise _invalide('sequences', 'SEQUENCE_INCONNUE', "Une séquence choisie n'appartient pas à cette formation.")
    return [s for s in sequences if s['id'] in choisies]


def _contenu(formation, concernes, objectifs, sequences, nombre, types):
    lignes = [f'Formation : {formation.intitule}', '', 'Objectifs à évaluer :']
    lignes += [f'{n}. {objectifs[n - 1]}' for n in concernes]
    lignes += ['', 'Programme :']
    lignes += [f"- {s['titre']} (objectifs {', '.join(map(str, s['objectifs'])) or 'aucun'}) : {s['contenu']} "
               f"Méthodes : {s['methodes']}" for s in sequences]
    lignes += ['', f'Nombre de questions : {nombre}', f"Types autorisés : {', '.join(types)}"]
    return '\n'.join(lignes)


def _texte(valeur):
    return valeur.strip()[:TEXTE_MAX] if isinstance(valeur, str) else ''


def _question(brute, types, concernes):
    """Une question de l'IA contrôlée (RG5), au format du contenu d'un quiz ; None si elle est inutilisable."""
    type_question, texte, objectif = brute.get('type'), _texte(brute.get('texte')), brute.get('objectif')
    options = VRAI_FAUX_OPTIONS if type_question == VRAI_FAUX else [_texte(o) for o in brute.get('options') or []]
    if type_question not in types or not texte or len(options) < 2 or not all(options):
        return None
    if isinstance(objectif, bool) or objectif not in concernes:
        return None
    bonnes = sorted({b for b in brute.get('bonnes_reponses') or [] if isinstance(b, int) and 0 <= b < len(options)})
    if type_question == ORDRE:
        bonnes = []
    elif type_question == CHOIX_MULTIPLE and not bonnes or type_question in (CHOIX_UNIQUE, VRAI_FAUX) and len(bonnes) != 1:
        return None
    return {'texte': texte, 'type': type_question, 'options': options, 'bonnes_reponses': bonnes, 'points': 1,
            'objectif': objectif, 'obligatoire': True, 'ia': True}


def choisir(questions, concernes, nombre):
    """Le nombre demandé de questions, dans l'ordre de l'IA, en gardant d'abord une question par objectif concerné ;
    IaReponseInvalide s'il en manque ou si un objectif n'est pas évalué (RG5)."""
    gardees = {next((i for i, q in enumerate(questions) if q['objectif'] == n), None) for n in concernes}
    if None in gardees or len(questions) < nombre or len(gardees) > nombre:
        raise IaReponseInvalide()
    for i in range(len(questions)):
        if len(gardees) == nombre:
            break
        gardees.add(i)
    return [questions[i] for i in sorted(gardees)]


class QuizIaService:
    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "resultat.formation",
                                   "resultat.type", "resultat.nombre", "erreur.champs"],
                message="Quiz proposé par l'IA : {resultat.nombre} questions")
    def proposer(self, utilisateur, donnees):
        """POST /formulaires/ia/quiz/ -> {quiz: {nom, introduction, sections}, formation, type, nombre} ; 403 si le
        compte n'est pas gestionnaire, 404 formation introuvable, 400 (liste « erreurs »), 503 IA_INDISPONIBLE."""
        organisme = centre_du_gestionnaire(utilisateur)
        formation, type_quiz, concernes, objectifs, sequences, nombre, types = lire_demande(utilisateur, donnees)
        reponse = service_ia.generer(organisme, utilisateur, FONCTION, CONSIGNES,
                                     _contenu(formation, concernes, objectifs, sequences, nombre, types), SCHEMA,
                                     max_tokens=MAX_TOKENS_MAXI)
        brutes = [q for q in reponse.get('questions') or [] if isinstance(q, dict)]
        questions = choisir([q for q in (_question(b, types, concernes) for b in brutes) if q], concernes, nombre)
        quiz = {'nom': f'{NOMS[type_quiz]} – {formation.intitule}'[:200], 'introduction': INTRODUCTIONS[type_quiz],
                'sections': [{'titre': NOMS[type_quiz], 'questions': questions}]}
        return {'quiz': quiz, 'formation': formation.pk, 'type': type_quiz, 'nombre': len(questions)}


quiz_ia_service = QuizIaService()
