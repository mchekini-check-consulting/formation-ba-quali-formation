"""SCRUM-313 « Page Agent IA : analyser les questionnaires et les réclamations » (couche service, indicateurs 30 à 32).

- RG1 : sont analysés, par session, les questionnaires Satisfaction à chaud, Satisfaction à froid, Avis de l'entreprise
  cliente, Avis du formateur, Avis du financeur (questionnaires fournis, retrouvés par « origine-CODE » ou par la
  version de l'organisme), et chaque réponse au Formulaire de réclamation. Pas les quiz ni les autres questionnaires.
- RG2 : prêt à analyser quand toutes les réponses sont reçues (une par destinataire envoyé) ou que la dernière relance
  automatique est passée (J+5 ou J+14 après l'envoi, comme les relances des questionnaires d'origine) ; sinon « en
  cours », avec la prochaine relance. Une réclamation est prête dès sa réception.
- RG5 : la note de satisfaction est calculée ici (pas par l'IA) : moyenne des questions sur 5 du questionnaire
  Satisfaction à chaud, réponses des 3 derniers mois ; évolution par rapport aux 3 mois d'avant.
- RG6, RG7 : la réponse de l'IA est contrôlée : constats sur au moins 2 réponses (une réclamation compte), source écrite
  par le code (« N stagiaires · formation » à partir de 3 réponses, sinon le type sans chiffre), aucun nom de personne,
  5 constats au plus, pas d'action en double avec le plan.
- RG8 : un questionnaire analysé n'est plus proposé, sauf s'il reçoit de nouvelles réponses. RG9 : gestionnaire.

L'IA ne reçoit que des moyennes et des textes de réponses, sans destinataire ; les noms des personnes et des
entreprises de l'organisme sont retirés avant l'envoi (RG-IA5). Journal : nombres seulement, jamais les réponses."""

import calendar
import unicodedata
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from quali_formation.ia.fournisseurs import MAX_TOKENS_MAXI
from quali_formation.ia.service import (
    REMPLACEMENT,
    anonymiser,
    personnes_organisme,
    service_ia,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    ActionAmelioration,
    AnalyseIA,
    Entreprise,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    Formulaire,
    QuestionnaireAnalyse,
    ReponseQuestionnaire,
    Session,
)
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.services import ErreurMetier

FONCTION = 'analyse_questionnaires'
RECLAMATION = 'RECLAMATION'
# Questionnaires analysés : libellé, libellé de la source sans chiffre (RG6), qui répond, relances automatiques (jours)
TYPES = {
    'SATISFACTION_CHAUD': ('Satisfaction à chaud', 'Satisfaction à chaud', 'stagiaires', (2, 5)),
    'SATISFACTION_FROID': ('Satisfaction à froid', 'Satisfaction à froid', 'stagiaires', (7, 14)),
    'AVIS_ENTREPRISE': ("Avis de l'entreprise cliente", "Avis de l'entreprise", 'entreprises', (7, 14)),
    'AVIS_FORMATEUR': ('Avis du formateur', 'Avis du formateur', 'formateurs', (2, 5)),
    'AVIS_FINANCEUR': ('Avis du financeur', 'Avis du financeur', 'financeurs', (14,)),
}
LIBELLE_RECLAMATION = 'Formulaire de réclamation'
# SCRUM-314 : motifs pour écarter une action proposée
MOTIFS_ECART = ('Déjà fait ou en cours', 'Pas prioritaire pour le moment', 'Pas pertinent')
COULEURS = ('POINT_FORT', 'A_AMELIORER', 'DEMANDE_CLIENT', 'RECLAMATION')
CONSTATS_MAX, REPONSES_MIN, SOURCE_CHIFFREE = 5, 2, 3
TEXTE_MAX, ORIGINE_MAX = 500, 255
NOTE_TRES_SATISFAITS, NOTE_SATISFAITS = Decimal('4.5'), Decimal(4)
QUESTIONS_NOTEES = {'echelle_1_5': 5, 'note_0_10': 10}
TEXTES_LIBRES = ('texte_court', 'texte_long')

CONSIGNES = """Tu aides un organisme de formation français à améliorer ses formations (Qualiopi, indicateurs 30 à 32).
Tu reçois des questionnaires de satisfaction, des avis et des réclamations, numérotés (Q1, Q2…).
Règles :
- 3 à 5 constats en français simple : points forts (POINT_FORT), points à améliorer (A_AMELIORER), demandes des
  clients (DEMANDE_CLIENT), réclamations (RECLAMATION). Pour chacun : le numéro du questionnaire et le nombre de
  réponses sur lesquelles il repose.
- 1 à 2 actions concrètes par difficulté (pas pour les points forts), avec une origine courte (ex. « Rythme · 5
  stagiaires ») et le numéro du questionnaire. Pas d'action déjà dans le plan.
- Aucun nom de personne ni d'entreprise ; pas de citation nominative ; n'invente aucun chiffre.
"""
SCHEMA = {
    'type': 'object',
    'required': ['constats', 'actions'],
    'properties': {
        'constats': {'type': 'array', 'items': {'type': 'object', 'required': ['couleur', 'texte', 'questionnaire', 'nb_reponses'],
                                                 'properties': {'couleur': {'type': 'string'}, 'texte': {'type': 'string'},
                                                                'questionnaire': {'type': 'integer'},
                                                                'nb_reponses': {'type': 'integer'}}}},
        'actions': {'type': 'array', 'items': {'type': 'object', 'required': ['texte', 'origine', 'questionnaire'],
                                               'properties': {'texte': {'type': 'string'}, 'origine': {'type': 'string'},
                                                              'questionnaire': {'type': 'integer'}}}},
    },
}


# ---- Questionnaires de l'organisme : prêts, en cours ----

def _codes(references):
    """Code du questionnaire fourni de chaque référence d'élément (« origine-CODE » ou version de l'organisme)."""
    ids = [int(r) for r in references if r.isdigit()]
    versions = dict(Formulaire.objects.filter(pk__in=ids, origine__isnull=False).values_list('pk', 'origine__code'))
    return {r: r.removeprefix('origine-') if r.startswith('origine-') else versions.get(int(r)) if r.isdigit() else None
            for r in references}


def _date_envoi(envoi):
    reelle = envoi.date_envoi_reelle
    return timezone.localtime(reelle).date() if reelle else envoi.date_envoi


def _envoyes(envoi):
    return sum(1 for d in envoi.destinataires.all() if d.date_envoi and d.statut in ('', EnvoiDestinataire.Statut.ENVOYE))


def _deja_analyses(organisme):
    """Nombre de réponses déjà analysées par élément (dernière analyse) et réclamations déjà analysées."""
    lignes = QuestionnaireAnalyse.objects.filter(analyse__organisme=organisme).order_by('id')
    par_element = {q.element_id: q.nb_reponses for q in lignes if q.reponse_id is None}
    return par_element, {q.reponse_id for q in lignes if q.reponse_id is not None}


class Questionnaire:
    """Un questionnaire d'une session (ou une réclamation) et ses réponses."""

    def __init__(self, code, element, envoi, reponses, envoyes=0, reclamation=None):
        self.code, self.element, self.envoi, self.reponses = code, element, envoi, reponses
        self.envoyes, self.reclamation = envoyes, reclamation
        self.session = envoi.session

    @property
    def identifiant(self):
        return f'r-{self.reclamation.pk}' if self.reclamation else f'q-{self.element.pk}'

    @property
    def type(self):
        return LIBELLE_RECLAMATION if self.reclamation else TYPES[self.code][0]

    def resume(self):
        formation = self.session.formation
        ligne = {'id': self.identifiant, 'formation': formation.intitule, 'formation_id': formation.pk, 'type': self.type,
                 'session': {'debut': self.session.date_debut, 'fin': self.session.date_fin},
                 'nb_reponses': len(self.reponses), 'reclamation': bool(self.reclamation)}
        if self.reclamation:
            ligne['date_reception'] = timezone.localtime(self.reclamation.date_reception).date()
        return ligne


def _prochaine_relance(code, envoi, aujourd_hui):
    jours = [_date_envoi(envoi) + timedelta(days=j) for j in TYPES[code][3]]
    return next((d for d in jours if d >= aujourd_hui), None)


def questionnaires(organisme, aujourd_hui=None):
    """-> (prêts, en cours) : RG1, RG2, RG8."""
    aujourd_hui = aujourd_hui or timezone.localdate()
    sessions = Session.objects.filter(formation__proprietaire__organisme=organisme)
    elements = list(EnvoiElement.objects.filter(type=EnvoiElement.Type.QUESTIONNAIRE, envoi__session__in=sessions,
                                                envoi__statut=Envoi.Statut.ENVOYE)
                    .select_related('envoi__session__formation').prefetch_related('envoi__destinataires', 'reponses'))
    codes = _codes({e.reference for e in elements})
    analyses, reclamations_analysees = _deja_analyses(organisme)
    prets, en_cours = [], []
    for element in elements:
        code, reponses = codes.get(element.reference), list(element.reponses.all())
        if code == RECLAMATION:
            prets += [Questionnaire(code, element, element.envoi, [r], reclamation=r) for r in reponses
                      if r.pk not in reclamations_analysees]
            continue
        deja_analyse = element.pk in analyses and len(reponses) <= analyses[element.pk]
        if code not in TYPES or deja_analyse:
            continue
        questionnaire = Questionnaire(code, element, element.envoi, reponses, _envoyes(element.envoi))
        derniere_relance = _date_envoi(element.envoi) + timedelta(days=TYPES[code][3][-1])
        if reponses and (len(reponses) >= questionnaire.envoyes or aujourd_hui > derniere_relance):
            prets.append(questionnaire)
        elif aujourd_hui <= derniere_relance:
            en_cours.append(questionnaire)
    return prets, en_cours


# ---- Note de satisfaction à chaud (RG5) ----

def mois_avant(jour, n):
    """Le même jour n mois plus tôt (le dernier jour du mois s'il n'existe pas)."""
    annee, mois = divmod(jour.year * 12 + jour.month - 1 - n, 12)
    mois += 1
    return date(annee, mois, min(jour.day, calendar.monthrange(annee, mois)[1]))


def _notes(reponse):
    contenu = reponse.questionnaire if isinstance(reponse.questionnaire, dict) else {}
    for s, section in enumerate(contenu.get('sections') or []):
        for q, question in enumerate(section.get('questions') or []):
            valeur = (reponse.reponses or {}).get(f'{s}-{q}')
            if question.get('type') == 'echelle_1_5' and isinstance(valeur, int) and not isinstance(valeur, bool) and 1 <= valeur <= 5:
                yield valeur


def _moyenne(reponses):
    notes = [n for r in reponses for n in _notes(r)]
    return (Decimal(sum(notes)) / len(notes)).quantize(Decimal('0.1'), ROUND_HALF_UP) if notes else None


def note_satisfaction(organisme, aujourd_hui=None):
    """-> (note des 3 derniers mois, note des 3 mois d'avant) ; None sans réponse sur la période."""
    aujourd_hui = aujourd_hui or timezone.localdate()
    elements = EnvoiElement.objects.filter(type=EnvoiElement.Type.QUESTIONNAIRE,
                                           envoi__session__formation__proprietaire__organisme=organisme)
    codes = _codes(set(elements.values_list('reference', flat=True)))
    chaud = [r for r, c in codes.items() if c == 'SATISFACTION_CHAUD']
    reponses = list(ReponseQuestionnaire.objects.filter(element__in=elements.filter(reference__in=chaud),
                                                        date_reception__date__gt=mois_avant(aujourd_hui, 6)))
    il_y_a_3_mois = mois_avant(aujourd_hui, 3)
    recentes = [r for r in reponses if timezone.localtime(r.date_reception).date() > il_y_a_3_mois]
    avant = [r for r in reponses if timezone.localtime(r.date_reception).date() <= il_y_a_3_mois]
    return _moyenne(recentes), _moyenne(avant)


def niveau(note):
    if note is None:
        return None
    if note >= NOTE_TRES_SATISFAITS:
        return 'Très satisfaits'
    return 'Satisfaits' if note >= NOTE_SATISFAITS else 'À surveiller'


# ---- Ce qui est envoyé à l'IA ----

def _texte_reponse(question, valeur):
    if question.get('type') in TEXTES_LIBRES and isinstance(valeur, str):
        return valeur.strip()
    if isinstance(valeur, dict) and isinstance(valeur.get('precision'), str):
        return valeur['precision'].strip()
    return ''


def _resume_question(question, valeurs):
    """Moyenne d'une question notée, ou textes d'une question ouverte."""
    lignes = []
    maximum = QUESTIONS_NOTEES.get(question.get('type'))
    notes = [v for v in valeurs if isinstance(v, int) and not isinstance(v, bool)]
    if maximum and notes:
        lignes.append(f"- {question.get('texte', '')} : {sum(notes) / len(notes):.1f} / {maximum} ({len(notes)} réponses)")
    textes = [t for t in (_texte_reponse(question, v) for v in valeurs) if t]
    if textes:
        lignes.append(f"- {question.get('texte', '')} :")
        lignes += [f'  « {t[:TEXTE_MAX]} »' for t in textes]
    return lignes


def _resume_reponses(reponses):
    """Moyenne de chaque question notée et textes des questions ouvertes (sans destinataire)."""
    contenu = reponses[0].questionnaire if reponses and isinstance(reponses[0].questionnaire, dict) else {}
    lignes = []
    for s, section in enumerate(contenu.get('sections') or []):
        for q, question in enumerate(section.get('questions') or []):
            lignes += _resume_question(question, [(r.reponses or {}).get(f'{s}-{q}') for r in reponses])
    return lignes


def _contenu(prets, plan):
    blocs = []
    for i, q in enumerate(prets, start=1):
        blocs.append(f"Q{i} · {q.type} · formation « {q.session.formation.intitule} » · {len(q.reponses)} "
                     f"{'réclamation' if q.reclamation else 'réponses'}")
        blocs += _resume_reponses(q.reponses)
        blocs.append('')
    blocs.append('Actions déjà dans le plan :')
    blocs += [f'- {texte}' for texte in plan] or ['- aucune']
    return '\n'.join(blocs)


def personnes_et_entreprises(organisme):
    """RG-IA5 : apprenants, formateurs, comptes, interlocuteurs et contacts (SCRUM-307), et noms des entreprises."""
    return personnes_organisme(organisme) + [('', nom) for nom in Entreprise.objects.filter(organisme=organisme)
                                             .values_list('raison_sociale', flat=True) if nom.strip()]


# ---- Contrôle de la réponse de l'IA (RG6, RG7) ----

def _propre(texte, personnes, maximum=TEXTE_MAX):
    """Texte sans nom connu de l'organisme ; vide s'il en contenait un (le texte n'a alors plus de sens)."""
    texte = texte.strip()[:maximum] if isinstance(texte, str) else ''
    return texte if texte and REMPLACEMENT not in anonymiser(texte, personnes) and REMPLACEMENT not in texte else ''


def source(questionnaire, nombre):
    """RG6 : « N stagiaires · formation » à partir de 3 réponses, sinon le type sans chiffre ; réclamation : son type et
    sa formation."""
    formation = questionnaire.session.formation.intitule
    if questionnaire.reclamation:
        return f'{LIBELLE_RECLAMATION} · {formation}'
    _, sans_chiffre, qui, _ = TYPES[questionnaire.code]
    return f'{nombre} {qui} · {formation}' if nombre >= SOURCE_CHIFFREE else sans_chiffre


def _questionnaire(prets, numero):
    return prets[numero - 1] if isinstance(numero, int) and not isinstance(numero, bool) and 1 <= numero <= len(prets) else None


def constats(reponse, prets, personnes):
    retenus = []
    for brut in reponse.get('constats') or []:
        q, couleur = _questionnaire(prets, brut.get('questionnaire')), brut.get('couleur')
        texte = _propre(brut.get('texte'), personnes)
        if q is None or couleur not in COULEURS or not texte:
            continue
        nombre = min(brut['nb_reponses'] if isinstance(brut.get('nb_reponses'), int) else 0, len(q.reponses))
        if nombre < REPONSES_MIN and not q.reclamation:
            continue
        retenus.append({'couleur': couleur, 'texte': texte, 'source': source(q, nombre)})
    return retenus[:CONSTATS_MAX]


def _cle(texte):
    """SCRUM-314 (RG1) : texte comparé sans accents, majuscules ni espaces en trop."""
    sans_accents = ''.join(c for c in unicodedata.normalize('NFD', texte) if not unicodedata.combining(c))
    return ' '.join(sans_accents.casefold().split())


def actions(reponse, prets, personnes, plan):
    deja, retenues = {_cle(t) for t in plan}, []
    for brut in reponse.get('actions') or []:
        q, texte = _questionnaire(prets, brut.get('questionnaire')), _propre(brut.get('texte'), personnes)
        if q is None or not texte or _cle(texte) in deja:
            continue
        deja.add(_cle(texte))
        retenues.append({'texte': texte, 'origine': _propre(brut.get('origine'), personnes, ORIGINE_MAX), 'questionnaire': q})
    return retenues


# ---- Lecture de la page et analyse ----

def _date_analyse(analyse):
    return timezone.localtime(analyse.date).date()


def _derniere_analyse(organisme):
    analyse = AnalyseIA.objects.filter(organisme=organisme).first()
    if analyse is None:
        return None
    evolution = (analyse.note_satisfaction - analyse.note_precedente
                 if analyse.note_satisfaction is not None and analyse.note_precedente is not None else None)
    return {'date': _date_analyse(analyse), 'note': analyse.note_satisfaction, 'niveau': niveau(analyse.note_satisfaction),
            'evolution': evolution, 'nb_reponses': analyse.nb_reponses, 'nb_reclamations': analyse.nb_reclamations,
            'constats': analyse.constats}


def _actions_proposees(organisme):
    return [{'id': a.pk, 'texte': a.texte, 'origine': a.origine, 'formation': a.formation.intitule if a.formation else None}
            for a in ActionAmelioration.objects.filter(organisme=organisme, statut=ActionAmelioration.Statut.PROPOSEE)
            .select_related('formation')]


def page(organisme):
    prets, en_cours = questionnaires(organisme)
    proposees = _actions_proposees(organisme)
    return {
        'prets': [q.resume() for q in prets],
        'en_cours': [{'formation': q.session.formation.intitule, 'type': q.type, 'recues': len(q.reponses),
                      'envoyees': q.envoyes, 'prochaine_relance': _prochaine_relance(q.code, q.envoi, timezone.localdate())}
                     for q in en_cours],
        'derniere_analyse': _derniere_analyse(organisme),
        'actions_proposees': proposees,
        'compteur': len(prets) + len(proposees),
        # SCRUM-314 : actions du plan à faire ou en cours (« N actions en cours »)
        'plan': {'en_cours': ActionAmelioration.objects.filter(
            organisme=organisme, statut__in=(ActionAmelioration.Statut.A_FAIRE, ActionAmelioration.Statut.EN_COURS)).count()},
    }


def _plan(organisme):
    """Textes déjà connus : proposés, dans le plan, faits et aussi écartés (SCRUM-314, RG1 : une proposition écartée
    n'est pas reproposée telle quelle)."""
    return list(ActionAmelioration.objects.filter(organisme=organisme).values_list('texte', flat=True))


class AmeliorationIaService:
    def lire(self, utilisateur):
        """GET /agent-ia/ : questionnaires prêts et en cours, dernière analyse, actions proposées, compteur du menu."""
        return page(centre_du_gestionnaire(utilisateur))

    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "resultat.nb_questionnaires",
                                   "resultat.nb_reponses", "resultat.nb_constats", "resultat.nb_actions"],
                message="Analyse des questionnaires par l'IA : {resultat.nb_constats} constats, {resultat.nb_actions} actions")
    def analyser(self, utilisateur):
        """POST /agent-ia/analyser/ : analyse tous les questionnaires prêts ; 400 s'il n'y en a pas, 503 si l'IA ne
        répond pas (rien n'est enregistré, les questionnaires restent prêts)."""
        organisme = centre_du_gestionnaire(utilisateur)
        prets, _ = questionnaires(organisme)
        if not prets:
            raise ErreurMetier('AUCUN_QUESTIONNAIRE', 'Aucun questionnaire à analyser', 400)
        personnes, plan = personnes_et_entreprises(organisme), _plan(organisme)
        reponse = service_ia.generer(organisme, utilisateur, FONCTION, CONSIGNES, _contenu(prets, plan), SCHEMA, personnes,
                                     max_tokens=MAX_TOKENS_MAXI)
        retenus, nouvelles = constats(reponse, prets, personnes), actions(reponse, prets, personnes, plan)
        note, precedente = note_satisfaction(organisme)
        reclamations = sum(1 for q in prets if q.reclamation)
        with transaction.atomic():
            analyse = AnalyseIA.objects.create(
                organisme=organisme, utilisateur=utilisateur, note_satisfaction=note, note_precedente=precedente,
                nb_reponses=sum(len(q.reponses) for q in prets if not q.reclamation), nb_reclamations=reclamations,
                constats=retenus)
            QuestionnaireAnalyse.objects.bulk_create(
                QuestionnaireAnalyse(analyse=analyse, session=q.session, element=q.element, reponse=q.reclamation,
                                     nb_reponses=len(q.reponses)) for q in prets)
            ActionAmelioration.objects.bulk_create(
                ActionAmelioration(organisme=organisme, analyse=analyse, texte=a['texte'], origine=a['origine'],
                                   session=a['questionnaire'].session, formation=a['questionnaire'].session.formation)
                for a in nouvelles)
        return {'page': page(organisme), 'nb_questionnaires': len(prets), 'nb_reponses': analyse.nb_reponses,
                'nb_constats': len(retenus), 'nb_actions': len(nouvelles)}


    # ---- SCRUM-314 : accepter ou écarter une action proposée (une à la fois : pas de « Tout accepter », RG5) ----

    @staticmethod
    def _proposee(organisme, pk):
        action = ActionAmelioration.objects.filter(organisme=organisme, pk=pk).first()
        if action is None:
            raise ErreurMetier('ACTION_INTROUVABLE', 'Action introuvable', 404)
        if action.statut != ActionAmelioration.Statut.PROPOSEE:
            raise ErreurMetier('DEJA_DECIDEE', 'Cette action a déjà été décidée', 409)
        return action

    @staticmethod
    def _decider(action, utilisateur, statut, **champs):
        for nom, valeur in champs.items():
            setattr(action, nom, valeur)
        action.statut, action.date_decision, action.decide_par = statut, timezone.now(), utilisateur
        action.save(update_fields=[*champs, 'statut', 'date_decision', 'decide_par'])

    def responsables(self, utilisateur):
        """GET /agent-ia/responsables/ : comptes de l'organisme (liste « Responsable »)."""
        organisme = centre_du_gestionnaire(utilisateur)
        return [{'id': u.pk, 'nom': u.nom_complet or u.email} for u in organisme.utilisateurs.all()]

    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "pk", "responsable", "echeance"],
                message="ACCEPTER_ACTION : action n° {pk} ajoutée au plan, responsable n° {responsable}, échéance {echeance}")
    def accepter(self, utilisateur, pk, responsable, echeance):
        """Ajoute l'action au plan (A_FAIRE) avec son responsable et sa date ; l'origine ne change pas."""
        organisme = centre_du_gestionnaire(utilisateur)
        action = self._proposee(organisme, pk)
        if not responsable or not echeance:
            raise ErreurMetier('CHAMPS_MANQUANTS', 'Choisissez le responsable et la date')
        compte = organisme.utilisateurs.filter(pk=responsable).first() if str(responsable).isdigit() else None
        if compte is None:
            raise ErreurMetier('RESPONSABLE_INCONNU', 'Choisissez un responsable de votre organisme')
        try:
            jour = date.fromisoformat(str(echeance))
        except ValueError:
            raise ErreurMetier('DATE_INVALIDE', 'Choisissez le responsable et la date') from None
        if jour < timezone.localdate():
            raise ErreurMetier('DATE_PASSEE', 'La date doit être aujourd’hui ou plus tard')
        self._decider(action, utilisateur, ActionAmelioration.Statut.A_FAIRE, responsable=compte, echeance=jour)
        return page(organisme)

    @log_metier("service", champs=["utilisateur.id", "utilisateur.organisme_id", "pk", "motif"],
                message="ECARTER_ACTION : action n° {pk} écartée ({motif})")
    def ecarter(self, utilisateur, pk, motif):
        """Écarte l'action avec son motif ; elle est gardée (visible pour l'audit), jamais supprimée."""
        organisme = centre_du_gestionnaire(utilisateur)
        action = self._proposee(organisme, pk)
        if motif not in MOTIFS_ECART:
            raise ErreurMetier('MOTIF_MANQUANT', 'Choisissez un motif')
        self._decider(action, utilisateur, ActionAmelioration.Statut.ECARTEE, motif=motif)
        return page(organisme)


amelioration_ia_service = AmeliorationIaService()

