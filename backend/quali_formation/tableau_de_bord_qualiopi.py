"""SCRUM-283 « Tableau de bord : conformité Qualiopi calculée à partir des preuves du logiciel » (couche service).

Lecture seule, sans période (RG29) : état actuel des 32 indicateurs (RG30) pour l'organisme du compte (RG11). Un
indicateur est validé si sa preuve réelle existe (RG31, correspondance dans qualiopi.py). Taux = validés ÷ 32 × 100
arrondi à l'unité (RG33), étiquette selon le taux (RG34), formations « Incomplète selon Qualiopi » (RG35).

Questionnaires envoyés : un élément d'envoi désigne un questionnaire fourni (« origine-CODE ») ou un formulaire de
l'organisme (son numéro). Un questionnaire personnalisé ou copié garde les indicateurs de son questionnaire d'origine
(on remonte les copies jusqu'à lui). Seuls les numéros principaux comptent : « 4, 8 (et 26 pour l'accessibilité) »
donne 4 et 8 (ce qui est entre parenthèses ne compte pas).
"""

import re

from quali_formation.models import (
    Envoi,
    EnvoiElement,
    FeuilleEmargement,
    Formateur,
    FormateurDocument,
    Formation,
    Formulaire,
    FormulaireOrigine,
    Session,
    TypeFormulaire,
    TypeModele,
)
from quali_formation.qualiopi import (
    CODE_RECLAMATION,
    INDICATEURS,
    NOMBRE_INDICATEURS,
    PREUVES,
    etiquette,
)
from quali_formation.services import formations_visibles
from quali_formation.tableau_de_bord import pourcentage

PREFIXE_ORIGINE = 'origine-'
PROFONDEUR_COPIES = 10  # garde-fou : une copie de copie de… (jamais plus de 2 niveaux en pratique)


def indicateurs_principaux(texte):
    """« 4, 8 (et 26 pour l'accessibilité) » -> {4, 8} : numéros hors parenthèses."""
    return {int(n) for n in re.findall(r'\d+', re.sub(r'\([^)]*\)', ' ', texte or ''))}


def _origine_du_formulaire(formulaire):
    """Questionnaire fourni d'où vient un formulaire de l'organisme (version personnalisée, copie, copie de copie)."""
    for _ in range(PROFONDEUR_COPIES):
        if formulaire is None or formulaire.origine_id:
            break
        formulaire = formulaire.source
    return formulaire.origine if formulaire is not None else None


def _formulaires_envoyes(sessions):
    """(questionnaires d'origine, type de chaque formulaire) des éléments « questionnaire » des envois partis."""
    references = set(EnvoiElement.objects.filter(envoi__session__in=sessions, envoi__statut=Envoi.Statut.ENVOYE,
                                                 type=EnvoiElement.Type.QUESTIONNAIRE).values_list('reference', flat=True))
    codes = {r.removeprefix(PREFIXE_ORIGINE) for r in references if r.startswith(PREFIXE_ORIGINE)}
    origines = list(FormulaireOrigine.objects.filter(code__in=codes))
    types = {o.type for o in origines}
    numeros = [int(r) for r in references if r.isdigit() and len(r) < 19]
    for formulaire in Formulaire.objects.filter(pk__in=numeros).select_related('origine', 'source'):
        types.add(formulaire.type)
        origine = _origine_du_formulaire(formulaire)
        if origine is not None:
            origines.append(origine)
    return origines, types


def _si(condition, code):
    return {code} if condition else set()


def _preuves_formulaires(sessions):
    """QUESTIONNAIRE_<n> des questionnaires envoyés, RECLAMATION_ENVOYEE, et QUIZ_OU_ATTESTATION_ENVOYE pour un quiz."""
    origines, types = _formulaires_envoyes(sessions)
    preuves = {f'QUESTIONNAIRE_{n}' for origine in origines for n in indicateurs_principaux(origine.indicateurs)}
    preuves |= _si(any(origine.code == CODE_RECLAMATION for origine in origines), 'RECLAMATION_ENVOYEE')
    return preuves | _si(TypeFormulaire.QUIZ in types, 'QUIZ_OU_ATTESTATION_ENVOYE')


def _preuves_documents(sessions):
    """CONVOCATION_ENVOYEE et QUIZ_OU_ATTESTATION_ENVOYE (attestation de fin) d'après les documents envoyés."""
    documents = set(EnvoiElement.objects.filter(envoi__session__in=sessions, envoi__statut=Envoi.Statut.ENVOYE,
                                                type=EnvoiElement.Type.DOCUMENT).values_list('reference', flat=True))
    return (_si(TypeModele.CONVOCATION in documents, 'CONVOCATION_ENVOYEE')
            | _si(TypeModele.ATTESTATION in documents, 'QUIZ_OU_ATTESTATION_ENVOYE'))


def _cv_de_tous_les_formateurs(utilisateur):
    """Au moins un formateur, et tous ont un CV."""
    formateurs = Formateur.objects.filter(organisme_id=utilisateur.organisme_id)
    return formateurs.exists() and not formateurs.exclude(documents__type=FormateurDocument.Type.CV).exists()


def _referent_handicap(utilisateur):
    return bool(utilisateur.organisme_id and (utilisateur.organisme.referent_handicap or '').strip())


def preuves_trouvees(utilisateur):
    """Codes des preuves réelles présentes dans les données de l'organisme (voir qualiopi.py)."""
    formations = formations_visibles(utilisateur)
    sessions = Session.objects.filter(formation__in=formations)
    return (_si(formations.filter(statut=Formation.Statut.VALIDEE).exists(), 'FORMATION_VALIDEE')
            | _preuves_formulaires(sessions)
            | _preuves_documents(sessions)
            | _si(FeuilleEmargement.objects.filter(session__in=sessions, cloturee_le__isnull=False).exists(), 'FEUILLE_CLOTUREE')
            | _si(_cv_de_tous_les_formateurs(utilisateur), 'CV_FORMATEURS')
            | _si(_referent_handicap(utilisateur), 'REFERENT_HANDICAP'))


class ConformiteQualiopiService:
    def conformite(self, utilisateur):
        """{valides, a_completer, total, taux, etiquette, formations_incompletes, indicateurs: [{numero, critere, libelle,
        valide, preuve}]}."""
        trouvees = preuves_trouvees(utilisateur)
        indicateurs = []
        for numero, critere, libelle in INDICATEURS:
            code, texte = PREUVES.get(numero, (None, ''))
            valide = code in trouvees
            indicateurs.append({'numero': numero, 'critere': critere, 'libelle': libelle, 'valide': valide,
                                'preuve': texte if valide else ''})
        valides = sum(1 for i in indicateurs if i['valide'])
        taux = pourcentage(valides, NOMBRE_INDICATEURS)
        incompletes = formations_visibles(utilisateur).filter(statut=Formation.Statut.INCOMPLETE).count()
        return {'valides': valides, 'a_completer': NOMBRE_INDICATEURS - valides, 'total': NOMBRE_INDICATEURS, 'taux': taux,
                'etiquette': etiquette(taux), 'formations_incompletes': incompletes, 'indicateurs': indicateurs}


conformite_qualiopi_service = ConformiteQualiopiService()
