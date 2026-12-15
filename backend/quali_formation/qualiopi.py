"""SCRUM-283 : référentiel national qualité (Qualiopi) et preuves trouvées dans le logiciel. Seul fichier à modifier pour
changer la correspondance « indicateur -> preuve » (RG31).

INDICATEURS (RG30) : les 32 indicateurs, avec leur critère (1 à 7) et un libellé court.
PREUVES (RG31) : pour chaque indicateur validable, la preuve réelle attendue (un document réellement utilisé, pas un
modèle simplement disponible), sous la forme (code de la preuve, texte affiché quand elle est trouvée). Les codes sont
calculés par tableau_de_bord_qualiopi.py. Un indicateur absent de PREUVES reste « à compléter ».
"""

INDICATEURS = (
    (1, 1, 'Information détaillée et accessible sur les prestations'),
    (2, 1, 'Indicateurs de résultats'),
    (3, 1, 'Taux d’obtention des certifications'),
    (4, 2, 'Analyse du besoin du bénéficiaire'),
    (5, 2, 'Objectifs opérationnels et évaluables'),
    (6, 2, 'Contenus et modalités adaptés aux objectifs'),
    (7, 2, 'Adéquation du contenu à la certification visée'),
    (8, 2, 'Positionnement à l’entrée'),
    (9, 3, 'Information sur les conditions de déroulement'),
    (10, 3, 'Adaptation, accompagnement et suivi'),
    (11, 3, 'Évaluation de l’atteinte des objectifs'),
    (12, 3, 'Engagement des bénéficiaires et prévention des ruptures'),
    (13, 3, 'Coordination de l’alternance'),
    (14, 3, 'Exercice de la citoyenneté (CFA)'),
    (15, 3, 'Droits et devoirs de l’apprenti (CFA)'),
    (16, 3, 'Conditions de présentation à la certification'),
    (17, 4, 'Moyens humains, techniques et locaux'),
    (18, 4, 'Coordination des acteurs internes et externes'),
    (19, 4, 'Ressources pédagogiques mises à disposition'),
    (20, 4, 'Référents pédagogique, administratif et handicap'),
    (21, 5, 'Compétences des intervenants'),
    (22, 5, 'Développement des compétences des salariés'),
    (23, 6, 'Veille légale et réglementaire'),
    (24, 6, 'Veille des emplois et des métiers'),
    (25, 6, 'Veille des innovations pédagogiques et technologiques'),
    (26, 6, 'Expertise et réseau du handicap'),
    (27, 6, 'Conformité de la sous-traitance'),
    (28, 6, 'Formation en situation de travail : partenaires'),
    (29, 6, 'Insertion professionnelle (CFA)'),
    (30, 7, 'Recueil des appréciations des parties prenantes'),
    (31, 7, 'Traitement des réclamations et difficultés'),
    (32, 7, 'Mesures d’amélioration continue'),
)
NOMBRE_INDICATEURS = len(INDICATEURS)

# Preuves (codes calculés dans tableau_de_bord_qualiopi.py) :
#   FORMATION_VALIDEE : au moins une formation « Validée »
#   QUESTIONNAIRE_<n> : un questionnaire dont les indicateurs principaux comprennent <n> a été envoyé (envoi « Envoyé »)
#   CONVOCATION_ENVOYEE : une convocation a été envoyée
#   QUIZ_OU_ATTESTATION_ENVOYE : un quiz ou une attestation de fin de formation a été envoyé
#   FEUILLE_CLOTUREE : au moins une feuille d'émargement clôturée
#   CV_FORMATEURS : tous les formateurs de l'organisme ont un CV (aucun formateur : non validé)
#   REFERENT_HANDICAP : référent handicap renseigné dans les informations du centre
#   RECLAMATION_ENVOYEE : le formulaire de réclamation a été envoyé
PREUVES = {
    1: ('FORMATION_VALIDEE', 'Formation validée'),
    4: ('QUESTIONNAIRE_4', 'Questionnaire d’analyse du besoin envoyé'),
    5: ('FORMATION_VALIDEE', 'Formation validée'),
    6: ('FORMATION_VALIDEE', 'Formation validée'),
    8: ('QUESTIONNAIRE_8', 'Questionnaire de positionnement envoyé'),
    9: ('CONVOCATION_ENVOYEE', 'Convocation envoyée'),
    10: ('QUESTIONNAIRE_10', 'Questionnaire de suivi envoyé'),
    11: ('QUIZ_OU_ATTESTATION_ENVOYE', 'Quiz ou attestation de fin envoyé'),
    12: ('FEUILLE_CLOTUREE', 'Feuille d’émargement clôturée'),
    21: ('CV_FORMATEURS', 'CV de tous les formateurs'),
    26: ('REFERENT_HANDICAP', 'Référent handicap renseigné'),
    30: ('QUESTIONNAIRE_30', 'Questionnaire d’appréciation envoyé'),
    31: ('RECLAMATION_ENVOYEE', 'Formulaire de réclamation envoyé'),
    32: ('RECLAMATION_ENVOYEE', 'Formulaire de réclamation envoyé'),
}

# Code du formulaire de réclamation fourni (questionnaires-et-quiz.json)
CODE_RECLAMATION = 'RECLAMATION'

# RG34 : étiquette selon le taux
ETIQUETTE_PRET = 'Prêt pour l’audit'  # 100 %
ETIQUETTE_BONNE_VOIE = 'En bonne voie'  # 70 à 99 %
ETIQUETTE_A_RENFORCER = 'À renforcer'  # moins de 70 %
SEUIL_BONNE_VOIE = 70


def etiquette(taux):
    """RG34 : « Prêt pour l'audit » à 100 %, « En bonne voie » de 70 à 99 %, « À renforcer » en dessous."""
    if taux >= 100:
        return ETIQUETTE_PRET
    return ETIQUETTE_BONNE_VOIE if taux >= SEUIL_BONNE_VOIE else ETIQUETTE_A_RENFORCER
