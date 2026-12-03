"""SCRUM-204 « Répondre à un questionnaire reçu par e-mail » (couche service). Le lien personnel est un code signé
(destinataire et questionnaire d'un envoi) : il ouvre le questionnaire sans connexion. Modifié, inconnu, ou dont l'envoi
ou le destinataire a été supprimé : « Ce lien n'est pas valide. ». Une seule réponse par destinataire et questionnaire,
jamais modifiée ; le questionnaire est enregistré tel qu'il a été affiché (SCRUM-175 mettra le lien dans l'e-mail)."""

import re
from types import SimpleNamespace

from django.core import signing
from django.db import IntegrityError, transaction
from django.utils import timezone

from quali_formation.documents_session import (
    VARIABLE,
    VARIABLES_HTML,
    Contexte,
    date_fr,
    valeurs_document,
)
from quali_formation.models import EnvoiDestinataire, EnvoiElement, ReponseQuestionnaire
from quali_formation.services import (
    ErreurMetier,
    FormulaireIntrouvable,
    formulaire_service,
)

SEL = 'quali_formation.reponse_questionnaire'
MESSAGE_LIEN_INVALIDE = 'Ce lien n’est pas valide.'
MESSAGE_OBLIGATOIRE = 'Cette question est obligatoire.'

# Valeurs attendues par type de question (le reste : texte libre)
CHOIX = ('choix_unique', 'choix_unique_note', 'vrai_faux_note', 'niveau_4')
OUI_NON = ('oui_non', 'oui_non_precision')
ECHELLES = {'echelle_1_5': (1, 5), 'note_0_10': (0, 10)}
NIVEAUX_OBJECTIFS = 4
LONGUEUR_TEXTE = 5000


def lien_invalide():
    return ErreurMetier('LIEN_INVALIDE', MESSAGE_LIEN_INVALIDE, 404)


def lien_personnel(destinataire, element):
    """Le code du lien personnel d'un destinataire pour un questionnaire de son envoi (signé : un code modifié est
    refusé)."""
    return signing.dumps([destinataire.pk, element.pk], salt=SEL)


def _objectifs(formation):
    """Lignes de l'auto-évaluation : les objectifs de la fiche formation, un par ligne (puces retirées)."""
    texte = (formation.valeurs or {}).get('objectifs') or ''
    texte = re.sub(r'<[^>]+>', '\n', str(texte))
    lignes = [re.sub(r'^[\s•\-–*·\d.)]+', '', ligne).strip() for ligne in texte.splitlines()]
    return [ligne for ligne in lignes if ligne] or ['Objectifs de la formation']


def _remplacer(valeur, valeurs):
    """Variables {{code}} remplacées dans tous les textes du questionnaire (vides si absentes, comme RG21)."""
    if isinstance(valeur, str):
        return VARIABLE.sub(lambda m: '' if m.group(1) in VARIABLES_HTML else valeurs.get(m.group(1), ''), valeur)
    if isinstance(valeur, list):
        return [_remplacer(v, valeurs) for v in valeur]
    if isinstance(valeur, dict):
        return {k: _remplacer(v, valeurs) for k, v in valeur.items()}
    return valeur


def _cle(s, q):
    return f'{s}-{q}'


class ReponseService:
    @staticmethod
    def _decoder(lien):
        """(destinataire, élément) du lien ; 404 LIEN_INVALIDE si le code est modifié ou inconnu, ou si l'envoi, le
        destinataire ou le questionnaire n'existe plus."""
        try:
            destinataire_id, element_id = signing.loads(str(lien), salt=SEL)
        except (signing.BadSignature, TypeError, ValueError):
            raise lien_invalide() from None
        destinataire = (EnvoiDestinataire.objects.filter(pk=destinataire_id)
                        .select_related('envoi__session__formation__proprietaire__organisme', 'apprenant__entreprise_cliente',
                                        'entreprise').first())
        element = EnvoiElement.objects.filter(pk=element_id, type=EnvoiElement.Type.QUESTIONNAIRE).first()
        if destinataire is None or element is None or element.envoi_id != destinataire.envoi_id:
            raise lien_invalide()
        return destinataire, element

    @staticmethod
    def _questionnaire(destinataire, element):
        """Le questionnaire tel qu'il est affiché : la version qui serait envoyée (copie de la formation, sinon version
        du centre, sinon modèle d'origine), variables remplacées pour ce destinataire."""
        session = destinataire.envoi.session
        proprietaire = session.formation.proprietaire
        organisme = proprietaire.organisme if proprietaire is not None else None
        centre = SimpleNamespace(organisme_id=organisme.pk if organisme is not None else None)
        try:
            formulaire, origine = formulaire_service._trouver(centre, element.reference)
        except FormulaireIntrouvable:
            raise lien_invalide() from None
        copie = formulaire_service._copies_de(centre, formulaire, origine).filter(formation=session.formation).first()
        source = copie or formulaire or origine
        apprenant = destinataire.apprenant
        entreprise = destinataire.entreprise or (apprenant.entreprise_cliente if apprenant is not None else None)
        contexte = Contexte(session=session, organisme=organisme, apprenant=apprenant, entreprise=entreprise,
                            apprenants=list(session.apprenants.all()), date_generation=timezone.localdate())
        contenu = _remplacer(source.contenu or {}, valeurs_document(contexte))
        objectifs = _objectifs(session.formation)
        for partie in contenu.get('sections', []):
            for question in partie.get('questions', []):
                if question.get('type') == 'auto_evaluation_objectifs':
                    question['objectifs'] = objectifs
        return {'nom': source.nom, 'introduction': contenu.get('introduction', ''),
                'sections': contenu.get('sections', [])}

    @staticmethod
    def _entete(destinataire):
        session = destinataire.envoi.session
        proprietaire = session.formation.proprietaire
        organisme = proprietaire.organisme if proprietaire is not None else None
        return {'organisme': organisme.raison_sociale if organisme is not None else '',
                'formation': session.formation.intitule,
                'date_debut': session.date_debut.isoformat(), 'date_fin': session.date_fin.isoformat()}

    @staticmethod
    def _deja_repondu(reponse):
        return {'deja_repondu': True, 'date_reception': timezone.localtime(reponse.date_reception).date().isoformat(),
                'message': f'Vous avez déjà répondu à ce questionnaire le '
                           f'{date_fr(timezone.localtime(reponse.date_reception).date())}.'}

    def lire(self, lien):
        """GET /reponses/<lien>/ : {organisme, formation, date_debut, date_fin, questionnaire: {nom, introduction,
        sections}, deja_repondu: false} ; après une réponse : {…, deja_repondu: true, date_reception, message}, sans
        les questions (critère 4). 404 LIEN_INVALIDE (critère 5)."""
        destinataire, element = self._decoder(lien)
        entete = self._entete(destinataire)
        reponse = ReponseQuestionnaire.objects.filter(destinataire=destinataire, element=element).first()
        if reponse is not None:
            return {**entete, 'nom': reponse.questionnaire.get('nom', element.nom), **self._deja_repondu(reponse)}
        questionnaire = self._questionnaire(destinataire, element)
        return {**entete, 'nom': questionnaire['nom'], 'questionnaire': questionnaire, 'deja_repondu': False}

    @staticmethod
    def _valeur(question, valeur):
        """La réponse nettoyée, ou None si elle est vide ; 400 REPONSE_INVALIDE si elle n'a pas la forme attendue."""
        invalide = ErreurMetier('REPONSE_INVALIDE', 'Une réponse n’est pas valide. Rechargez la page.')
        type_question, options = question.get('type'), question.get('options') or []
        if valeur is None or valeur == '' or valeur == []:
            return None
        if type_question in CHOIX:
            if not isinstance(valeur, int) or isinstance(valeur, bool) or not 0 <= valeur < len(options):
                raise invalide
            return valeur
        if type_question in ('choix_multiple', 'choix_multiple_note'):
            if not isinstance(valeur, list) or not all(isinstance(v, int) and not isinstance(v, bool)
                                                       and 0 <= v < len(options) for v in valeur):
                raise invalide
            return sorted(set(valeur))
        if type_question in ECHELLES:
            de, a = ECHELLES[type_question]
            if not isinstance(valeur, int) or isinstance(valeur, bool) or not de <= valeur <= a:
                raise invalide
            return valeur
        if type_question in OUI_NON:
            reponse = valeur.get('reponse') if isinstance(valeur, dict) else None
            if reponse is None:
                return None
            if reponse not in ('OUI', 'NON'):
                raise invalide
            precision = valeur.get('precision') if type_question == 'oui_non_precision' else None
            precision = precision.strip()[:LONGUEUR_TEXTE] if isinstance(precision, str) else ''
            return {'reponse': reponse, 'precision': precision} if type_question == 'oui_non_precision' else {'reponse': reponse}
        if type_question == 'auto_evaluation_objectifs':
            objectifs = question.get('objectifs') or []
            if not isinstance(valeur, list) or len(valeur) != len(objectifs) or not all(
                    v is None or (isinstance(v, int) and not isinstance(v, bool) and 0 <= v < NIVEAUX_OBJECTIFS)
                    for v in valeur):
                raise invalide
            return None if any(v is None for v in valeur) else valeur
        if type_question == 'nombre':
            texte = str(valeur).strip().replace(',', '.')
            if not re.fullmatch(r'-?\d+(\.\d+)?', texte):
                raise ErreurMetier('REPONSE_INVALIDE', 'Indiquez un nombre.')
            return texte
        if not isinstance(valeur, str):
            raise invalide
        return valeur.strip()[:LONGUEUR_TEXTE] or None

    def repondre(self, lien, reponses):
        """POST /reponses/<lien>/ {reponses: {"<partie>-<question>": valeur}} : enregistre les réponses avec le
        questionnaire tel qu'affiché. 400 QUESTIONS_OBLIGATOIRES (liste `questions` des clés à remplir, rien n'est
        enregistré, critère 3) ; 409 DEJA_REPONDU (critère 4) ; 404 LIEN_INVALIDE (critère 5)."""
        destinataire, element = self._decoder(lien)
        existante = ReponseQuestionnaire.objects.filter(destinataire=destinataire, element=element).first()
        if existante is not None:
            raise ErreurMetier('DEJA_REPONDU', self._deja_repondu(existante)['message'], 409)
        questionnaire = self._questionnaire(destinataire, element)
        recues = reponses if isinstance(reponses, dict) else {}
        retenues, manquantes = {}, []
        for s, partie in enumerate(questionnaire['sections']):
            for q, question in enumerate(partie.get('questions', [])):
                valeur = self._valeur(question, recues.get(_cle(s, q)))
                if valeur is None:
                    if question.get('obligatoire'):
                        manquantes.append(_cle(s, q))
                else:
                    retenues[_cle(s, q)] = valeur
        if manquantes:
            raise ErreurMetier('QUESTIONS_OBLIGATOIRES', 'Répondez aux questions obligatoires signalées.',
                               questions=manquantes)
        try:
            with transaction.atomic():
                reponse = ReponseQuestionnaire.objects.create(envoi_id=destinataire.envoi_id, destinataire=destinataire,
                                                              element=element, questionnaire=questionnaire,
                                                              reponses=retenues)
        except IntegrityError:  # deux envois simultanés : la première réponse est gardée
            existante = ReponseQuestionnaire.objects.get(destinataire=destinataire, element=element)
            raise ErreurMetier('DEJA_REPONDU', self._deja_repondu(existante)['message'], 409) from None
        return {'message': 'Merci, vos réponses ont bien été enregistrées.',
                'date_reception': timezone.localtime(reponse.date_reception).date().isoformat()}

    @staticmethod
    def liens_de_l_element(element):
        """« Copier le lien » (onglet Documents) : le lien personnel de chaque destinataire de l'envoi pour ce
        questionnaire, et s'il a déjà répondu."""
        repondu = set(element.reponses.values_list('destinataire_id', flat=True))
        return [{'destinataire': d.nom, 'categorie': d.categorie, 'lien': lien_personnel(d, element),
                 'repondu': d.pk in repondu} for d in element.envoi.destinataires.all()]


reponse_service = ReponseService()
