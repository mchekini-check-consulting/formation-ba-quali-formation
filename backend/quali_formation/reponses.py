"""SCRUM-204 « Répondre à un questionnaire reçu par e-mail » (couche service). Le lien personnel est un code signé
(destinataire et questionnaire d'un envoi) : il ouvre le questionnaire sans connexion. Modifié, inconnu, ou dont l'envoi
ou le destinataire a été supprimé : « Ce lien n'est pas valide. ». Une seule réponse par destinataire et questionnaire,
jamais modifiée ; le questionnaire est enregistré tel qu'il a été affiché (SCRUM-175 mettra le lien dans l'e-mail).
SCRUM-277 : un quiz passe par la même page ; il est mélangé et noté selon ses paramètres (quiz.py), et son résultat
(score, palier, correction si elle est affichée) est renvoyé à l'envoi et à chaque réouverture du lien."""

import re
from types import SimpleNamespace

from django.core import signing
from django.db import IntegrityError, transaction
from django.utils import timezone

from quali_formation import quiz
from quali_formation.documents_session import (
    VARIABLE,
    VARIABLES_HTML,
    Contexte,
    date_fr,
    valeurs_document,
)
from quali_formation.models import (
    EnvoiDestinataire,
    EnvoiElement,
    ReponseQuestionnaire,
    TypeFormulaire,
)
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
CLE_REPONSE = 'reponse'
SECTIONS = 'sections'
OBJECTIFS = 'objectifs'


def lien_invalide():
    return ErreurMetier('LIEN_INVALIDE', MESSAGE_LIEN_INVALIDE, 404)


def lien_personnel(destinataire, element):
    """Le code du lien personnel d'un destinataire pour un questionnaire de son envoi (signé : un code modifié est
    refusé)."""
    return signing.dumps([destinataire.pk, element.pk], salt=SEL)


def _objectifs(formation):
    """Lignes de l'auto-évaluation : les objectifs de la fiche formation, un par ligne (puces retirées)."""
    texte = (formation.valeurs or {}).get(OBJECTIFS) or ''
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


# ---- Contrôle d'une réponse, par type de question ----

def _invalide(message='Une réponse n’est pas valide. Rechargez la page.'):
    return ErreurMetier('REPONSE_INVALIDE', message)


def _entier_entre(valeur, de, a):
    """Vrai pour un entier (pas un booléen) compris entre `de` et `a` inclus."""
    return isinstance(valeur, int) and not isinstance(valeur, bool) and de <= valeur <= a


def _choix_unique(question, valeur):
    if not _entier_entre(valeur, 0, len(question.get('options') or []) - 1):
        raise _invalide()
    return valeur


def _choix_multiple(question, valeur):
    dernier = len(question.get('options') or []) - 1
    if not isinstance(valeur, list) or not all(_entier_entre(v, 0, dernier) for v in valeur):
        raise _invalide()
    return sorted(set(valeur))


def _echelle(question, valeur):
    de, a = ECHELLES[question['type']]
    if not _entier_entre(valeur, de, a):
        raise _invalide()
    return valeur


def _oui_non(question, valeur):
    if not isinstance(valeur, dict):
        raise _invalide()
    reponse = valeur.get(CLE_REPONSE)
    if reponse is None:
        return None
    if reponse not in ('OUI', 'NON'):
        raise _invalide()
    if question['type'] != 'oui_non_precision':
        return {CLE_REPONSE: reponse}
    precision = valeur.get('precision')
    return {CLE_REPONSE: reponse, 'precision': precision.strip()[:LONGUEUR_TEXTE] if isinstance(precision, str) else ''}


def _auto_evaluation(question, valeur):
    objectifs = question.get(OBJECTIFS) or []
    if not isinstance(valeur, list) or len(valeur) != len(objectifs):
        raise _invalide()
    if not all(v is None or _entier_entre(v, 0, NIVEAUX_OBJECTIFS - 1) for v in valeur):
        raise _invalide()
    return None if None in valeur else valeur


def _ordre(question, valeur):
    """Remettre dans l'ordre (SCRUM-277) : chaque élément affiché une fois, dans l'ordre choisi."""
    if not isinstance(valeur, list) or not all(_entier_entre(v, 0, len(valeur) - 1) for v in valeur):
        raise _invalide()
    if sorted(valeur) != list(range(len(question.get('options') or []))):
        raise _invalide()
    return valeur


def _nombre(question, valeur):
    texte = str(valeur).strip().replace(',', '.')
    if not re.fullmatch(r'-?\d+(\.\d+)?', texte):
        raise _invalide('Indiquez un nombre.')
    return texte


def _texte(question, valeur):
    if not isinstance(valeur, str):
        raise _invalide()
    return valeur.strip()[:LONGUEUR_TEXTE] or None


_CONTROLE = {
    **dict.fromkeys(CHOIX, _choix_unique),
    'choix_multiple': _choix_multiple, 'choix_multiple_note': _choix_multiple,
    **dict.fromkeys(ECHELLES, _echelle),
    **dict.fromkeys(OUI_NON, _oui_non),
    'auto_evaluation_objectifs': _auto_evaluation,
    'nombre': _nombre,
    quiz.REMETTRE_EN_ORDRE: _ordre,
}


def _organisme(session):
    """Le centre de la session : celui du compte qui a créé la formation (None s'il n'existe plus)."""
    return getattr(session.formation.proprietaire, 'organisme', None)


def _ajouter_objectifs(contenu, objectifs):
    """Lignes des questions « Auto-évaluation par objectif » : les objectifs de la formation."""
    questions = (q for partie in contenu.get(SECTIONS, []) for q in partie.get('questions', []))
    for question in questions:
        if question.get('type') == 'auto_evaluation_objectifs':
            question[OBJECTIFS] = objectifs


def _cle(s, q):
    return f'{s}-{q}'


def est_quiz(questionnaire):
    """Vrai pour un quiz (SCRUM-277) ; un questionnaire enregistré avant n'a pas de type."""
    return questionnaire.get('type') == TypeFormulaire.QUIZ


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
        organisme = _organisme(session)
        centre = SimpleNamespace(organisme_id=getattr(organisme, 'pk', None))
        try:
            formulaire, origine = formulaire_service._trouver(centre, element.reference)
        except FormulaireIntrouvable:
            raise lien_invalide() from None
        copie = formulaire_service._copies_de(centre, formulaire, origine).filter(formation=session.formation).first()
        source = copie or formulaire or origine
        apprenant = destinataire.apprenant
        entreprise = destinataire.entreprise or getattr(apprenant, 'entreprise_cliente', None)
        contexte = Contexte(session=session, organisme=organisme, apprenant=apprenant, entreprise=entreprise,
                            apprenants=list(session.apprenants.all()), date_generation=timezone.localdate())
        contenu = _remplacer(source.contenu or {}, valeurs_document(contexte))
        _ajouter_objectifs(contenu, _objectifs(session.formation))
        if source.type != TypeFormulaire.QUIZ:
            return {'nom': source.nom, 'introduction': contenu.get('introduction', ''),
                    SECTIONS: contenu.get(SECTIONS, [])}
        parametres = quiz.parametres_du_quiz(source)
        quiz.preparer(contenu, parametres, f'{destinataire.pk}-{element.pk}')
        return {'nom': source.nom, 'type': TypeFormulaire.QUIZ, 'introduction': contenu.get('introduction', ''),
                SECTIONS: contenu.get(SECTIONS, []), 'parametres': parametres}

    @staticmethod
    def _entete(destinataire):
        session = destinataire.envoi.session
        return {'organisme': getattr(_organisme(session), 'raison_sociale', ''),
                'formation': session.formation.intitule,
                'date_debut': session.date_debut.isoformat(), 'date_fin': session.date_fin.isoformat()}

    @staticmethod
    def _deja_repondu(reponse):
        """Critère 4 ; quiz (SCRUM-277) : « Vous avez déjà passé ce quiz le … », avec le résultat."""
        jour = timezone.localtime(reponse.date_reception).date()
        if not est_quiz(reponse.questionnaire):
            return {'deja_repondu': True, 'date_reception': jour.isoformat(),
                    'message': f'Vous avez déjà répondu à ce questionnaire le {date_fr(jour)}.'}
        return {'deja_repondu': True, 'date_reception': jour.isoformat(), 'quiz': True,
                'message': f'Vous avez déjà passé ce quiz le {date_fr(jour)}.', 'resultat': quiz.resultat(reponse)}

    @staticmethod
    def _refus_deja_repondu(reponse):
        """409 DEJA_REPONDU (critère 4) : « Vous avez déjà répondu à ce questionnaire le … »."""
        return ErreurMetier('DEJA_REPONDU', ReponseService._deja_repondu(reponse)['message'], 409)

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
        if est_quiz(questionnaire):  # SCRUM-277 : jamais les bonnes réponses avant l'envoi
            return {**entete, 'nom': questionnaire['nom'], 'questionnaire': quiz.version_publique(questionnaire),
                    'quiz': True, 'deja_repondu': False}
        return {**entete, 'nom': questionnaire['nom'], 'questionnaire': questionnaire, 'deja_repondu': False}

    @staticmethod
    def _valeur(question, valeur):
        """La réponse nettoyée, ou None si elle est vide ; 400 REPONSE_INVALIDE si elle n'a pas la forme attendue."""
        if valeur is None or valeur == '' or valeur == []:
            return None
        return _CONTROLE.get(question.get('type'), _texte)(question, valeur)

    def _reponses_retenues(self, questionnaire, reponses):
        """Réponses nettoyées, par clé « <partie>-<question> » (vides retirées) ; 400 QUESTIONS_OBLIGATOIRES (liste
        `questions` des clés obligatoires sans réponse) : rien n'est enregistré (critère 3)."""
        recues = reponses if isinstance(reponses, dict) else {}
        retenues, manquantes = {}, []
        for s, partie in enumerate(questionnaire[SECTIONS]):
            for q, question in enumerate(partie.get('questions', [])):
                valeur = self._valeur(question, recues.get(_cle(s, q)))
                if valeur is not None:
                    retenues[_cle(s, q)] = valeur
                elif question.get('obligatoire'):
                    manquantes.append(_cle(s, q))
        if manquantes:
            raise ErreurMetier('QUESTIONS_OBLIGATOIRES', 'Répondez aux questions obligatoires signalées.',
                               questions=manquantes)
        return retenues

    def repondre(self, lien, reponses):
        """POST /reponses/<lien>/ {reponses: {"<partie>-<question>": valeur}} : enregistre les réponses avec le
        questionnaire tel qu'affiché. 400 QUESTIONS_OBLIGATOIRES (liste `questions` des clés à remplir, rien n'est
        enregistré, critère 3) ; 409 DEJA_REPONDU (critère 4) ; 404 LIEN_INVALIDE (critère 5)."""
        destinataire, element = self._decoder(lien)
        existante = ReponseQuestionnaire.objects.filter(destinataire=destinataire, element=element).first()
        if existante is not None:
            raise self._refus_deja_repondu(existante)
        questionnaire = self._questionnaire(destinataire, element)
        retenues = self._reponses_retenues(questionnaire, reponses)
        note = {}
        if est_quiz(questionnaire):  # SCRUM-277 : résultat enregistré avec les réponses
            note = {k: v for k, v in quiz.noter(questionnaire, retenues).items() if k != 'points'}
        try:
            with transaction.atomic():
                reponse = ReponseQuestionnaire.objects.create(envoi_id=destinataire.envoi_id, destinataire=destinataire,
                                                              element=element, questionnaire=questionnaire,
                                                              reponses=retenues, **note)
        except IntegrityError:  # deux envois simultanés : la première réponse est gardée
            existante = ReponseQuestionnaire.objects.get(destinataire=destinataire, element=element)
            raise self._refus_deja_repondu(existante) from None
        merci = {'message': 'Merci, vos réponses ont bien été enregistrées.',
                 'date_reception': timezone.localtime(reponse.date_reception).date().isoformat()}
        return {**merci, 'resultat': quiz.resultat(reponse)} if note else merci

    @staticmethod
    def liens_de_l_element(element):
        """« Copier le lien » (onglet Documents) : le lien personnel de chaque destinataire de l'envoi pour ce
        questionnaire, et s'il a déjà répondu."""
        repondu = set(element.reponses.values_list('destinataire_id', flat=True))
        return [{'destinataire': d.nom, 'categorie': d.categorie, 'lien': lien_personnel(d, element),
                 'repondu': d.pk in repondu} for d in element.envoi.destinataires.all()]


reponse_service = ReponseService()
