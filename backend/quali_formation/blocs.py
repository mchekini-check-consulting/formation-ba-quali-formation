"""Les 13 blocs Qualiopi et le calcul de complétude (même règles que frontend/src/formations/catalogue.js)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Question:
    cle: str
    groupe: str | None = None  # RG09 : une seule réponse du groupe suffit
    hors_presentiel: bool = False  # RG10 : demandée seulement si la modalité n'est pas Présentiel
    # SCRUM-296 : demandée seulement si la réponse à la clé donnée est dans la liste, ex. ('reconnaissance', ('RNCP',))
    si: tuple[str, tuple[str, ...]] | None = None


@dataclass(frozen=True)
class Bloc:
    id: str
    titre: str
    partie: int  # RG07 : 0 La formation, 1 Accès et tarif, 2 Évaluation et suivi
    questions: tuple[Question, ...]


def _q(*cles):
    return tuple(Question(c) for c in cles)


# SCRUM-296 (RG2, RG3) : types de reconnaissance ; code de la fiche et certificateur pour les certifications
RECONNAISSANCES = {
    'ATTESTATION': 'Attestation de fin de formation',
    'RNCP': 'Certification enregistrée au RNCP',
    'RS': 'Certification au Répertoire spécifique (RS)',
    'BLOC': 'Bloc de compétences',
    'CQP': 'Certificat de qualification professionnelle (CQP)',
    'AUTRE': 'Autre',
}
CERTIFICATIONS = ('RNCP', 'RS', 'BLOC')
NATURE_PAR_DEFAUT = 'Action de formation'  # RG4, RG11

# RG8 : le détail affiché dans la pop-up « Valider » pour chaque réponse manquante
MANQUES_RECONNAISSANCE = {
    'reconnaissance': 'Type de reconnaissance non renseigné',
    'reconnaissance_code': 'Code de la fiche (RNCP / RS) non renseigné',
    'certificateur': 'Certificateur non renseigné',
    'reconnaissance_autre': 'Type de reconnaissance « Autre » à préciser',
    'nature_action': "Nature de l'action non renseignée",
    'part_distance': 'Part à distance non renseignée',
}

RECONNAISSANCE = (
    Question('reconnaissance'),
    Question('reconnaissance_code', si=('reconnaissance', CERTIFICATIONS)),
    Question('certificateur', si=('reconnaissance', CERTIFICATIONS)),
    Question('reconnaissance_autre', si=('reconnaissance', ('AUTRE',))),
    Question('nature_action'),
    Question('part_distance', hors_presentiel=True),
    Question('document'),
)

PARTIES = ('La formation', 'Accès et tarif', 'Évaluation et suivi')

BLOCS = (
    Bloc('public', 'Public et prérequis', 0, _q('public', 'besoin', 'prerequis')),
    Bloc('objectifs', 'Objectifs', 0, _q('objectifs')),
    Bloc('programme', 'Programme', 0, ()),  # complet selon les séquences (RG16)
    Bloc('methodes', 'Méthodes et moyens', 0, _q('methodes', 'materiel', 'supports')),
    Bloc('intervenants', 'Formateurs', 0, (Question('formateurs'), Question('assistance_dist', hors_presentiel=True))),
    Bloc('acces', 'Accès et inscription', 1, _q('acces', 'delai', 'lieu', 'contact')),
    Bloc('tarif', 'Tarif et financement', 1, _q('tarif', 'unite', 'taxe', 'financements')),
    Bloc('handicap', 'Accessibilité handicap', 1, _q('ref_handicap', 'amenagements', 'locaux')),
    Bloc('positionnement', 'Évaluation avant la formation', 2, _q('positionnement')),
    Bloc('evaluation', 'Évaluation des acquis', 2, _q('eval_pendant', 'evaluation', 'criteres')),
    Bloc('suivi', 'Reconnaissance et document remis', 2, RECONNAISSANCE),
    Bloc('satisfaction', 'Satisfaction', 2, _q('satisfaction')),
    Bloc('resultats', 'Indicateurs de résultats', 2, (Question('resultats_mesures', groupe='res'), Question('resultats_plan', groupe='res'))),
)


def rempli(valeur):
    """Une réponse texte non vide, ou une liste avec au moins un élément non vide."""
    if isinstance(valeur, list):
        return any(str(x if x is not None else '').strip() for x in valeur)
    return str(valeur if valeur is not None else '').strip() != ''


def demandee(question, valeurs, modalite):
    """RG10 : pas en Présentiel si `hors_presentiel` ; SCRUM-296 : seulement si la condition `si` est remplie."""
    if question.hors_presentiel and modalite == 'PRESENTIEL':
        return False
    return question.si is None or valeurs.get(question.si[0]) in question.si[1]


def bloc_complet(bloc, valeurs, modalite, nb_sequences):
    """RG08 : toutes les questions visibles ont une réponse (RG09 pour les groupes, RG10 pour l'assistance)."""
    if bloc.id == 'programme':
        # Les séquences enregistrées sont toujours complètes (contrôlées à l'enregistrement, RG18)
        return nb_sequences > 0
    groupes = {}
    for q in (q for q in bloc.questions if demandee(q, valeurs, modalite)):
        if q.groupe:
            groupes[q.groupe] = groupes.get(q.groupe, False) or rempli(valeurs.get(q.cle))
        elif not rempli(valeurs.get(q.cle)):
            return False
    return all(groupes.values())


def blocs_manquants(valeurs, modalite, nb_sequences):
    return [b for b in BLOCS if not bloc_complet(b, valeurs or {}, modalite, nb_sequences)]


def manques_reconnaissance(valeurs, modalite):
    """SCRUM-296 (RG8) : les réponses manquantes du bloc « Reconnaissance et document remis », pour la pop-up
    « Valider » (le document remis est signalé par la ligne du bloc)."""
    valeurs = valeurs or {}
    return [texte for q in RECONNAISSANCE if (texte := MANQUES_RECONNAISSANCE.get(q.cle))
            and demandee(q, valeurs, modalite) and not rempli(valeurs.get(q.cle))]


def nettoyer_reconnaissance(valeurs, modalite):
    """SCRUM-296 (RG3, RG5) : les réponses du bloc qui ne servent plus sont retirées ; le code de la fiche est mis en
    majuscules."""
    valeurs = {k: v for k, v in valeurs.items()
               if not any(q.cle == k and not demandee(q, valeurs, modalite) for q in RECONNAISSANCE)}
    if isinstance(valeurs.get('reconnaissance_code'), str):
        valeurs['reconnaissance_code'] = valeurs['reconnaissance_code'].strip().upper()
    return valeurs
