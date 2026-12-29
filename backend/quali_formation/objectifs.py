"""SCRUM-110 : objectifs pédagogiques de la formation, un par un, reliés aux séquences du programme.

- RG-110-2 : la lettre d'un objectif vient de sa position (A, B… Z, AA, AB…) ; elle n'est pas stockée.
- RG-110-7 : contrôles du programme (non bloquants) : aucun objectif, objectif sans séquence, séquence sans objectif.
- Compatibilité : `valeurs['objectifs']` (texte, un objectif par ligne) reste recalculé à chaque enregistrement, pour
  {{formation_objectifs}}, l'auto-évaluation par objectif et la complétude des blocs (RG-110-9)."""

import re

from quali_formation.models import FormationObjectif, SequenceObjectif

# Même découpage que objList() (frontend/src/formations/catalogue.js) : une ligne ou un « ; » = un objectif
_PUCE = re.compile(r'^[\s•\-–*·]+')


def lettre(position):
    """0 -> A, 25 -> Z, 26 -> AA, 27 -> AB (RG-110-2)."""
    texte, n = '', position + 1
    while n > 0:
        n, reste = divmod(n - 1, 26)
        texte = chr(65 + reste) + texte
    return texte


def position(lettre_objectif):
    """« A » -> 0, « AB » -> 27 ; None si ce n'est pas une lettre d'objectif."""
    texte = str(lettre_objectif or '').strip().upper()
    if not texte.isascii() or not texte.isalpha():
        return None
    n = 0
    for c in texte:
        n = n * 26 + ord(c) - 64
    return n - 1


def meme_objectif(a, b):
    """RG-110-3 : majuscules et espaces en trop ignorés."""
    return ' '.join(str(a).split()).casefold() == ' '.join(str(b).split()).casefold()


def decouper(texte):
    """Objectifs d'un ancien texte libre (SCRUM-20) : puces et point final retirés, première lettre en majuscule,
    doublons ignorés."""
    objectifs = []
    for morceau in re.split(r'[\n;]', re.sub(r'<[^>]+>', '\n', str(texte or ''))):
        libelle = _PUCE.sub('', morceau).strip().rstrip('.').strip()
        if libelle and not any(meme_objectif(libelle, o) for o in objectifs):
            objectifs.append(libelle[0].upper() + libelle[1:])
    return objectifs


def texte(libelles):
    """`valeurs['objectifs']` recalculé : un objectif par ligne."""
    return '\n'.join(libelles)


def alertes(libelles, objectifs_des_sequences):
    """RG-110-7 : contrôles du programme. `objectifs_des_sequences` : pour chaque séquence (dans l'ordre), les
    positions de ses objectifs."""
    travailles = {p for positions in objectifs_des_sequences for p in positions}
    sans_sequence = [lettre(i) for i in range(len(libelles)) if i not in travailles]
    sans_objectif = [n for n, positions in enumerate(objectifs_des_sequences, start=1) if not positions]
    return {
        'aucun_objectif': not libelles,
        'objectifs_sans_sequence': sans_sequence,
        'sequences_sans_objectif': sans_objectif,
        'tout_relie': bool(libelles) and not sans_sequence and not sans_objectif,
    }


def heures(valeur):
    """14 -> « 14 », 13.5 -> « 13,5 » (comme fmt() de l'écran)."""
    return f'{round(float(valeur), 2):g}'.replace('.', ',')


def ecart_duree(duree_sequences, duree_formation):
    """SCRUM-310 (RG4) : contrôle de la durée totale du programme ; None si elle est égale à la durée de la formation
    (ou s'il n'y a rien à comparer)."""
    if not duree_formation or abs(float(duree_sequences) - float(duree_formation)) < 0.01:
        return None
    return (f'La durée des séquences ({heures(duree_sequences)} h) ne correspond pas à la durée de la formation '
            f'({heures(duree_formation)} h)')


def manques_validation(alerte, nb_sequences, duree_sequences=0, duree_formation=None):
    """RG-110-8 : lignes de la pop-up « Valider » (comme le prototype : un objectif n'est signalé sans séquence que si
    le programme en a, une séquence sans objectif que si la formation en a). SCRUM-310 : la durée totale des séquences,
    si le programme en a."""
    manques = []
    if alerte['aucun_objectif']:
        manques.append('Aucun objectif pédagogique saisi')
    if nb_sequences:
        manques += [f"L'objectif {x} n'est travaillé dans aucune séquence" for x in alerte['objectifs_sans_sequence']]
    if not alerte['aucun_objectif']:
        manques += [f"La séquence {n} n'est reliée à aucun objectif" for n in alerte['sequences_sans_objectif']]
    ecart = ecart_duree(duree_sequences, duree_formation) if nb_sequences else None
    return [*manques, ecart] if ecart else manques


def lus(formation):
    """Les objectifs enregistrés (dans l'ordre) et, pour chaque séquence, les positions de ses objectifs."""
    objectifs = list(formation.objectifs.all())
    rang = {o.pk: i for i, o in enumerate(objectifs)}
    par_sequence = [sorted(rang[lien.objectif_id] for lien in s.liens_objectifs.all()) for s in formation.sequences.all()]
    return objectifs, par_sequence


def alertes_objectifs(formation):
    """Contrôles d'une formation enregistrée (fiche, GET /formations/<id>/)."""
    objectifs, par_sequence = lus(formation)
    return alertes([o.libelle for o in objectifs], par_sequence)


def remplacer(formation, libelles, sequences, objectifs_des_sequences):
    """Les objectifs de la formation et les liens de ses séquences (`sequences` : enregistrées, dans l'ordre)."""
    formation.objectifs.all().delete()  # leurs liens partent avec eux (RG-110-4)
    FormationObjectif.objects.bulk_create(
        FormationObjectif(formation=formation, ordre=i, libelle=libelle) for i, libelle in enumerate(libelles))
    crees = list(FormationObjectif.objects.filter(formation=formation).order_by('ordre', 'id'))
    SequenceObjectif.objects.bulk_create(
        SequenceObjectif(sequence=s, objectif=crees[p])
        for s, positions in zip(sequences, objectifs_des_sequences, strict=True) for p in sorted(set(positions)))


def reprendre(formation):
    """Reprise d'une formation sans objectifs un par un (données de démonstration) : objectifs découpés depuis le texte,
    séquences reliées par leur ancien « Objectif visé »."""
    libelles = decouper((formation.valeurs or {}).get('objectifs'))
    sequences = list(formation.sequences.all())
    liens = [[i for i, o in enumerate(libelles) if meme_objectif(o, s.objectif_vise.rstrip('.'))][:1] for s in sequences]
    remplacer(formation, libelles, sequences, liens)
