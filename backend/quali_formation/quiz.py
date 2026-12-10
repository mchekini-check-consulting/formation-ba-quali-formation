"""SCRUM-277 « Passer un quiz reçu par e-mail » : règles du quiz (sans base ni HTTP), utilisées par la page publique de
réponse (reponses.py, SCRUM-204).

- Affichage : questions mélangées dans chaque partie si le paramètre « mélange » est activé (SCRUM-239 ; questions
  seulement, pas les réponses : décision BA). « Remettre dans l'ordre » : éléments toujours présentés dans le désordre
  (sinon la réponse est donnée). Le mélange dépend seulement du lien : la page affichée et la réponse envoyée voient
  le même quiz : l'ordre est calculé à partir du lien (empreinte SHA-256), sans tirage au hasard. Les bonnes
  réponses ne partent jamais vers le navigateur avant l'envoi des réponses.
- Notation, sur les questions notées automatiquement (décisions BA) : choix unique et vrai / faux : tous les points
  si la réponse est bonne ; choix multiples : tout ou rien (tous les points seulement si exactement les bonnes réponses
  sont cochées ; une bonne oubliée ou une mauvaise cochée : 0) ; remettre dans l'ordre : tous les points si l'ordre
  est exact. La réponse libre corrigée par le formateur est hors du score. Palier selon le pourcentage et les paliers du quiz (RG57)."""

import hashlib
from decimal import ROUND_HALF_UP, Decimal

from quali_formation.services import PARAMETRES_QUIZ_DEFAUT

SECTIONS = 'sections'
QUESTIONS = 'questions'
BONNES = 'bonnes_reponses'
ORDRE = 'ordre'  # remettre dans l'ordre : indices des éléments affichés, dans le bon ordre
POINTS = 'points'
UNE_BONNE_REPONSE = ('choix_unique_note', 'vrai_faux_note')
CHOIX_MULTIPLE = 'choix_multiple_note'
REMETTRE_EN_ORDRE = 'ordre_note'
NOTEES_AUTOMATIQUEMENT = (*UNE_BONNE_REPONSE, CHOIX_MULTIPLE, REMETTRE_EN_ORDRE)
CORRIGEE_PAR_FORMATEUR = 'texte_long_corrige'

ACQUIS, EN_COURS, NON_ACQUIS = 'ACQUIS', 'EN_COURS', 'NON_ACQUIS'
PALIERS = {ACQUIS: 'Acquis', EN_COURS: 'En cours d’acquisition', NON_ACQUIS: 'Non acquis'}
CENTIEME = Decimal('0.01')


def parametres_du_quiz(source):
    """Paramètres du quiz (SCRUM-239) ; ceux proposés par défaut (RG57) s'il n'en a pas."""
    return {**PARAMETRES_QUIZ_DEFAUT, **(getattr(source, 'parametres', None) or {})}


def _melange(graine, nombre):
    """Indices 0..nombre-1 mélangés, toujours dans le même ordre pour la même graine : chaque indice est classé selon
    l'empreinte SHA-256 de « graine:indice » (pas de tirage au hasard)."""
    return sorted(range(nombre), key=lambda i: hashlib.sha256(f'{graine}:{i}'.encode()).hexdigest())


def _desordre(graine, nombre):
    """Comme `_melange`, mais jamais dans l'ordre exact (dès 2 éléments) : décalé d'un cran s'il tombe dessus."""
    indices = _melange(graine, nombre)
    if nombre >= 2 and indices == sorted(indices):
        return indices[1:] + indices[:1]
    return indices


def _remettre_en_desordre(question, graine):
    """Éléments affichés dans le désordre ; `ordre` : indices affichés, dans le bon ordre (celui du modèle)."""
    options = question.get('options') or []
    affiches = _desordre(graine, len(options))
    question['options'] = [options[i] for i in affiches]
    question[ORDRE] = [affiches.index(i) for i in range(len(options))]


def preparer(contenu, parametres, graine):
    """Le quiz tel qu'il est affiché pour ce lien (`graine`), bonnes réponses comprises (jamais servi tel quel avant
    l'envoi des réponses : voir `version_publique`)."""
    for s, partie in enumerate(contenu.get(SECTIONS, [])):
        questions = partie.get(QUESTIONS, [])
        if parametres.get('melange'):
            questions[:] = [questions[i] for i in _melange(f'{graine}:partie-{s}', len(questions))]
        for q, question in enumerate(questions):
            if question.get('type') == REMETTRE_EN_ORDRE:
                _remettre_en_desordre(question, f'{graine}:ordre-{s}-{q}')
    return contenu


def version_publique(questionnaire):
    """Le quiz sans ses bonnes réponses ni ses paramètres : ce que voit le navigateur avant l'envoi."""
    sections = [{**partie, QUESTIONS: [{k: v for k, v in q.items() if k not in (BONNES, ORDRE)}
                                       for q in partie.get(QUESTIONS, [])]}
                for partie in questionnaire.get(SECTIONS, [])]
    return {k: v for k, v in questionnaire.items() if k != 'parametres'} | {SECTIONS: sections}


def _points(question):
    points = question.get(POINTS, 1)
    return Decimal(str(points)) if isinstance(points, (int, float)) and not isinstance(points, bool) else Decimal(1)


def _part_obtenue(question, valeur):
    """Part des points obtenue (0 à 1) pour une question notée automatiquement ; 0 sans réponse."""
    if valeur is None:
        return Decimal(0)
    type_question = question.get('type')
    if type_question == REMETTRE_EN_ORDRE:
        return Decimal(1 if valeur == question.get(ORDRE) else 0)
    bonnes = set(question.get(BONNES) or [])
    if type_question in UNE_BONNE_REPONSE:
        return Decimal(1 if valeur in bonnes else 0)
    # Choix multiples : tout ou rien (décision BA, recette SCRUM-277) : exactement les bonnes réponses, rien d'autre
    return Decimal(1 if bonnes and set(valeur) == bonnes else 0)


def palier(pourcentage, parametres):
    """Palier du quiz (RG57) : « Acquis » dès le palier Acquis, « En cours d'acquisition » dès le palier En cours."""
    if pourcentage >= parametres['acquis']:
        return ACQUIS
    return EN_COURS if pourcentage >= parametres['en_cours'] else NON_ACQUIS


def _cle(s, q):
    return f'{s}-{q}'


def noter(questionnaire, reponses):
    """{score, total, pourcentage, palier, points: {"<partie>-<question>": {obtenus, sur}}} ; questions corrigées par
    le formateur : {a_corriger: true}, hors du score. Sans question notée automatiquement : pourcentage None, sans
    palier."""
    score, total, points = Decimal(0), Decimal(0), {}
    for s, partie in enumerate(questionnaire.get(SECTIONS, [])):
        for q, question in enumerate(partie.get(QUESTIONS, [])):
            type_question = question.get('type')
            if type_question == CORRIGEE_PAR_FORMATEUR:
                points[_cle(s, q)] = {'a_corriger': True, 'sur': _points(question)}
            elif type_question in NOTEES_AUTOMATIQUEMENT:
                sur = _points(question)
                obtenus = (sur * _part_obtenue(question, reponses.get(_cle(s, q)))).quantize(CENTIEME, ROUND_HALF_UP)
                points[_cle(s, q)] = {'obtenus': obtenus, 'sur': sur}
                score += obtenus
                total += sur
    if total == 0:
        return {'score': score, 'total': total, 'pourcentage': None, 'palier': '', 'points': points}
    pourcentage = int((score * 100 / total).quantize(Decimal(1), ROUND_HALF_UP))
    return {'score': score, 'total': total, 'pourcentage': pourcentage,
            'palier': palier(pourcentage, questionnaire.get('parametres') or PARAMETRES_QUIZ_DEFAUT), 'points': points}


def _nombre(valeur):
    """Nombre lisible en JSON : entier si possible (14), sinon décimal (13.5)."""
    valeur = Decimal(valeur).normalize()
    return int(valeur) if valeur == valeur.to_integral_value() else float(valeur)


def resume(reponse):
    """Score et palier d'un quiz enregistré (SCRUM-278 : aussi dans la fenêtre « Destinataires » du gestionnaire)."""
    return {'score': _nombre(reponse.score), 'total': _nombre(reponse.total), 'pourcentage': reponse.pourcentage,
            'palier': reponse.palier, 'palier_libelle': PALIERS.get(reponse.palier, '')}


def resultat(reponse, correction=None):
    """Résultat d'un quiz enregistré : score, palier ; avec la correction (quiz affiché, bonnes réponses, ses réponses,
    points par question) si `correction` est vrai. Par défaut (apprenant) : selon le paramètre « correction affichée »
    du quiz ; SCRUM-278 : toujours pour le gestionnaire (décision BA)."""
    questionnaire = reponse.questionnaire
    if correction is None:
        correction = (questionnaire.get('parametres') or {}).get('correction')
    if not correction:
        return resume(reponse)
    points = {k: {c: _nombre(v) if c in ('obtenus', 'sur') else v for c, v in p.items()}
              for k, p in noter(questionnaire, reponse.reponses)['points'].items()}
    return {**resume(reponse), 'correction': {'questionnaire': {k: v for k, v in questionnaire.items() if k != 'parametres'},
                                     'reponses': reponse.reponses, 'points': points}}
