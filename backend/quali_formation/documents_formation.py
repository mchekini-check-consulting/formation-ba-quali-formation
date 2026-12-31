"""Bibliothèque : « Créer un document » pour une formation (RG-M30 à RG-M34).

Fenêtre « Créer un document » : Document, Questionnaire ou Quiz, à partir de zéro (nom obligatoire) ou à partir de la
Bibliothèque (= « Dupliquer » existant, RG-M23). RG-M33 : rien n'est créé avant « Enregistrer » dans l'éditeur ; c'est
à ce moment que l'écran appelle POST /formations/<id>/documents/ avec le contenu.

Les documents créés à partir de zéro sont des `ModeleFormation` d'origine CREE (sans type de document) ; les
questionnaires et quiz créés à partir de zéro sont des `Formulaire` de la formation au statut CREE.
"""

from django.db import transaction

from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    Formation,
    Formulaire,
    ModeleFormation,
    ModeleOrigine,
    TypeFormulaire,
    TypeModele,
)
from quali_formation.services import (
    CHAMP_ORGANISME,
    GARDER_SIGNATURE,
    PARAMETRES_QUIZ_DEFAUT,
    ErreurMetier,
    FormationArchivee,
    FormationIntrouvable,
    FormulaireIntrouvable,
    ModeleIntrouvable,
    SignatureModeleRefusee,
    _chaine,
    _verifier_contenu,
    controler_formulaire,
    decrire_document_cree,
    dictionnaire_variables,
    fichier_word,
    formations_visibles,
    formulaire_service,
    modele_service,
    sans_marques_ia,
)
from quali_formation.signature import SignatureRefusee, controler_reglages

DOCUMENT = 'DOCUMENT'
CONTENU = 'contenu'
TYPES = (DOCUMENT, TypeFormulaire.QUESTIONNAIRE, TypeFormulaire.QUIZ)
ZERO, BIBLIOTHEQUE = 'ZERO', 'BIBLIOTHEQUE'
MOTS = {DOCUMENT: 'document', TypeFormulaire.QUESTIONNAIRE: 'questionnaire', TypeFormulaire.QUIZ: 'quiz'}
TAILLE_MAX_NOM = 150


def _refus(code, message):
    return ErreurMetier(code, message)


def _signature(signature):
    """RG-M32 : réglages de la carte « Signature électronique » d'un document créé (None sans signature)."""
    try:
        return controler_reglages(signature)
    except SignatureRefusee as refus:
        raise SignatureModeleRefusee(refus) from refus


class DocumentFormationService:

    @staticmethod
    def _formation(utilisateur, formation_id):
        """La formation de l'organisme connecté (404 sinon)."""
        formation = formations_visibles(utilisateur).filter(pk=formation_id).first()
        if formation is None:
            raise FormationIntrouvable()
        return formation

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", "resultat.id"],
                message="Document créé pour la formation")
    def creer(self, utilisateur, formation_id, donnees):
        """POST /formations/<id>/documents/ {type, depart, modele?, nom?, contenu, signature?, parametres?,
        nom_fichier_importe?} -> 201 l'élément enregistré.
        Contrôles, dans l'ordre : 404 formation d'un autre organisme ; 400 FORMATION_ARCHIVEE (RG-M30) ; 400
        TYPE_INVALIDE, DEPART_INVALIDE ; « À partir de zéro » : 400 NOM_OBLIGATOIRE ; « À partir de la Bibliothèque » :
        400 MODELE_OBLIGATOIRE, MODELE_INVALIDE (modèle inconnu ou d'un autre type), 409 si la formation a déjà sa
        version de ce modèle (RG16)."""
        formation = self._formation(utilisateur, formation_id)
        if formation.statut == Formation.Statut.ARCHIVEE:
            raise FormationArchivee()
        type_element, depart = donnees.get('type'), donnees.get('depart')
        if type_element not in TYPES:
            raise _refus('TYPE_INVALIDE', 'Choisissez un document, un questionnaire ou un quiz.')
        if depart not in (ZERO, BIBLIOTHEQUE):
            raise _refus('DEPART_INVALIDE', 'Choisissez un point de départ.')
        if depart == BIBLIOTHEQUE:
            return self._depuis_bibliotheque(utilisateur, formation, type_element, donnees)
        nom = _chaine(donnees.get('nom'))
        if not nom:
            raise _refus('NOM_OBLIGATOIRE', f'Donnez un nom au {MOTS[type_element]}.')
        if len(nom) > TAILLE_MAX_NOM:
            raise _refus('NOM_TROP_LONG', f'Le nom ne doit pas dépasser {TAILLE_MAX_NOM} caractères.')
        if type_element == DOCUMENT:
            return self._document_cree(formation, nom, donnees)
        return self._formulaire_cree(utilisateur, formation, type_element, nom, donnees)

    @staticmethod
    def _depuis_bibliotheque(utilisateur, formation, type_element, donnees):
        """« À partir de la Bibliothèque » = « Dupliquer » (RG-M23) : mêmes services que la fenêtre « Dupliquer »."""
        modele = donnees.get('modele')
        if modele in (None, ''):
            raise _refus('MODELE_OBLIGATOIRE', 'Choisissez un modèle.')
        invalide = _refus('MODELE_INVALIDE', f'Ce modèle n’est pas un {MOTS[type_element]} de la Bibliothèque.')
        if type_element == DOCUMENT:
            if not ModeleOrigine.objects.filter(type=str(modele).upper()).exists():
                raise invalide
            if str(modele).upper() == TypeModele.EMARGEMENT:
                return DocumentFormationService._feuille_emargement(formation, donnees)
            return modele_service.creer_modele_formation(utilisateur, formation.pk, modele, donnees.get(CONTENU),
                                                         donnees.get('nom_fichier_importe'))
        try:
            formulaire, origine = formulaire_service._formulaire_de_la_bibliotheque(utilisateur, modele)
        except FormulaireIntrouvable:
            raise invalide from None
        if (formulaire or origine).type != type_element:
            raise invalide
        return formulaire_service.creer_copie(utilisateur, formation.pk, modele, donnees.get(CONTENU),
                                              donnees.get('parametres'))

    @staticmethod
    def _feuille_emargement(formation, donnees):
        """SCRUM-267 (RG-M23, RG-M30) : une formation peut avoir plusieurs modèles de feuille d'émargement, chacun avec
        un nom ; ils ne remplacent pas le modèle des Documents types : on les choisit dans la session (RG-E49).
        Enregistrés comme documents de la formation (ouverts par leur numéro), de type EMARGEMENT, jamais signés ni
        envoyés (RG-M35)."""
        nom = _chaine(donnees.get('nom'))
        if not nom:
            raise _refus('NOM_OBLIGATOIRE', 'Donnez un nom à ce modèle de feuille d’émargement.')
        if len(nom) > TAILLE_MAX_NOM:
            raise _refus('NOM_TROP_LONG', f'Le nom ne doit pas dépasser {TAILLE_MAX_NOM} caractères.')
        contenu, nom_fichier = donnees.get(CONTENU), donnees.get('nom_fichier_importe')
        _verifier_contenu(contenu, nom_fichier)
        modele = ModeleFormation.objects.create(
            formation=formation, type=TypeModele.EMARGEMENT, origine=ModeleFormation.Origine.CREE, nom=nom,
            contenu=contenu, nom_fichier_importe=nom_fichier[:255] if nom_fichier else None)
        return decrire_document_cree(modele, dictionnaire_variables())

    @staticmethod
    def _document_cree(formation, nom, donnees):
        """RG-M31 : document propre à la formation ; RG-M32 : signature seulement si « Ce document doit être signé »."""
        contenu, nom_fichier = donnees.get(CONTENU), donnees.get('nom_fichier_importe')
        _verifier_contenu(contenu, nom_fichier)
        modele = ModeleFormation.objects.create(
            formation=formation, type=None, origine=ModeleFormation.Origine.CREE, nom=nom, contenu=contenu,
            nom_fichier_importe=nom_fichier[:255] if nom_fichier else None, signature=_signature(donnees.get('signature')))
        return decrire_document_cree(modele, dictionnaire_variables())

    @staticmethod
    def _formulaire_cree(utilisateur, formation, type_formulaire, nom, donnees):
        """Questionnaire ou quiz propre à la formation (statut CREE) : mêmes contrôles qu'à la création dans la
        Bibliothèque (RG51) ; quiz : paramètres par défaut s'ils ne sont pas envoyés (RG57). SCRUM-312 : le marqueur `ia`
        des questions proposées par l'IA n'est pas enregistré."""
        contenu = donnees.get(CONTENU)
        quiz = type_formulaire == TypeFormulaire.QUIZ
        parametres = (donnees.get('parametres') or dict(PARAMETRES_QUIZ_DEFAUT)) if quiz else None
        controler_formulaire(type_formulaire, nom, contenu, parametres)
        with transaction.atomic():
            formulaire = Formulaire.objects.create(
                organisme_id=utilisateur.organisme_id, type=type_formulaire, formation=formation, nom=nom,
                statut=Formulaire.Statut.CREE, parametres=parametres, maj_par=utilisateur,
                contenu=sans_marques_ia({'introduction': contenu.get('introduction', ''), 'sections': contenu['sections']}))
        return formulaire_service.obtenir(utilisateur, formulaire.pk)

    # ---- Document créé à partir de zéro : éditeur (GET / PUT) et Word ----

    def _document(self, utilisateur, formation_id, document_id):
        formation = self._formation(utilisateur, formation_id)
        modele = (ModeleFormation.objects.filter(formation=formation, pk=document_id,
                                                 origine=ModeleFormation.Origine.CREE)
                  .select_related('formation').first())
        if modele is None:
            raise ModeleIntrouvable()
        return modele

    def obtenir(self, utilisateur, formation_id, document_id):
        """GET /formations/<id>/documents/<n°>/ : le document pour l'éditeur ; 404 (autre organisme, autre formation)."""
        return decrire_document_cree(self._document(utilisateur, formation_id, document_id), dictionnaire_variables())

    @log_metier("service", champs=[CHAMP_ORGANISME, "formation_id", "document_id"],
                message="Document de la formation modifié")
    def modifier(self, utilisateur, formation_id, document_id, contenu, nom_fichier_importe=None,
                 signature=GARDER_SIGNATURE):
        """PUT /formations/<id>/documents/<n°>/ {contenu, nom_fichier_importe?, signature?} : « Enregistrer » ;
        sans `signature`, celle déjà enregistrée est gardée (comme les documents types)."""
        modele = self._document(utilisateur, formation_id, document_id)
        _verifier_contenu(contenu, nom_fichier_importe)
        modele.contenu = contenu
        if nom_fichier_importe:
            modele.nom_fichier_importe = nom_fichier_importe[:255]
        if signature is not GARDER_SIGNATURE:
            modele.signature = _signature(signature)
        modele.save()
        return decrire_document_cree(modele, dictionnaire_variables())

    def exporter_word(self, utilisateur, formation_id, document_id):
        """GET /formations/<id>/documents/<n°>/export.docx : le document ENREGISTRÉ en .docx."""
        modele = self._document(utilisateur, formation_id, document_id)
        champs_log = {'class': 'DocumentFormationService', 'method': 'exporter_word', 'formation_id': str(formation_id)}
        if utilisateur.organisme_id is not None:
            champs_log[CHAMP_ORGANISME] = str(utilisateur.organisme_id)
        return fichier_word(modele.contenu, modele.nom, champs_log)


document_formation_service = DocumentFormationService()
