"""SCRUM-202 « Créer le plan d'envoi à partir du plan type » : règles métier (couche service). Liste de référence des
envois habituels, dates calculées à partir de la session, destinataires par catégorie, envois sans fichier (« Document
à ajouter » / « Questionnaire à choisir ») et envois bloqués faute de destinataire (« Aucune entreprise dans la
session »), qui se débloquent tout seuls. Décisions de la BA : rien n'est prérempli ; les destinataires sont figés à la
création (seul un envoi bloqué reçoit ensuite ses destinataires) ; une ligne n'est bloquée que si aucun de ses
destinataires n'existe dans la session."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.db import transaction

from quali_formation.envois import (
    PARIS,
    Categorie,
    controler_a_venir,
    envoi_service,
    interlocuteur_destinataire,
    maintenant_paris,
)
from quali_formation.models import (
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    reference_est_quiz,
)
from quali_formation.services import ErreurMetier, email_entreprise, session_service

Attente = Envoi.Attente

# Catégories de destinataires d'une ligne du plan (PARTICULIER : apprenant sans entreprise cliente)
ENTREPRISE, APPRENANT, PARTICULIER = 'ENTREPRISE', 'APPRENANT', 'PARTICULIER'
LIBELLES_CATEGORIE = {ENTREPRISE: 'Entreprises', APPRENANT: 'Apprenants', PARTICULIER: 'Particuliers'}
MOTIFS_BLOCAGE = {ENTREPRISE: 'Aucune entreprise dans la session', APPRENANT: 'Aucun apprenant dans la session',
                  PARTICULIER: 'Aucun particulier dans la session'}
DEBUT, FIN = 'DEBUT', 'FIN'
NEUF_HEURES, SEIZE_HEURES_TRENTE = time(9, 0), time(16, 30)


@dataclass(frozen=True)
class LignePlan:
    code: str
    nom: str
    attente: str  # DOCUMENT ou QUESTIONNAIRE
    categories: tuple
    base: str  # DEBUT ou FIN de la session
    decalage: int  # en jours
    heure: time
    mode: str


_AUTO, _RAPPEL = Envoi.Mode.AUTOMATIQUE, Envoi.Mode.RAPPEL
_D, _Q = Attente.DOCUMENT, Attente.QUESTIONNAIRE

# Liste de référence de l'US (ordre d'affichage)
PLAN_TYPE = (
    LignePlan('ANALYSE_BESOIN', 'Analyse du besoin', _Q, (ENTREPRISE, APPRENANT), DEBUT, -30, NEUF_HEURES, _AUTO),
    LignePlan('DEVIS', 'Devis', _D, (ENTREPRISE,), DEBUT, -25, NEUF_HEURES, _RAPPEL),
    LignePlan('PROGRAMME', 'Programme', _D, (ENTREPRISE, APPRENANT), DEBUT, -25, NEUF_HEURES, _AUTO),
    LignePlan('CONVENTION', 'Convention de formation', _D, (ENTREPRISE,), DEBUT, -21, NEUF_HEURES, _RAPPEL),
    LignePlan('CONTRAT', 'Contrat de formation', _D, (PARTICULIER,), DEBUT, -21, NEUF_HEURES, _RAPPEL),
    LignePlan('REGLEMENT', 'Règlement intérieur', _D, (APPRENANT,), DEBUT, -21, NEUF_HEURES, _AUTO),
    LignePlan('CONVOCATION', 'Convocation', _D, (APPRENANT,), DEBUT, -7, NEUF_HEURES, _AUTO),
    LignePlan('POSITIONNEMENT', 'Test de positionnement', _Q, (APPRENANT,), DEBUT, -5, NEUF_HEURES, _AUTO),
    LignePlan('EVALUATION', 'Évaluation des acquis', _Q, (APPRENANT,), FIN, 0, SEIZE_HEURES_TRENTE, _AUTO),
    LignePlan('SATISFACTION_CHAUD', 'Satisfaction à chaud', _Q, (APPRENANT,), FIN, 0, SEIZE_HEURES_TRENTE, _AUTO),
    LignePlan('ATTESTATION', 'Attestation de fin de formation', _D, (APPRENANT, ENTREPRISE), FIN, 1, NEUF_HEURES,
              _AUTO),
    LignePlan('SATISFACTION_FROID', 'Satisfaction à froid', _Q, (APPRENANT, ENTREPRISE), FIN, 60, NEUF_HEURES, _AUTO),
)
LIGNES = {ligne.code: ligne for ligne in PLAN_TYPE}
TYPES_ACCEPTES = {_D: (EnvoiElement.Type.DOCUMENT, EnvoiElement.Type.FICHIER), _Q: (EnvoiElement.Type.QUESTIONNAIRE,)}
# SCRUM-284 (décision BA) : lignes rangées dans l'onglet Quiz, qui attendent un quiz (les autres lignes « questionnaire »
# attendent un questionnaire qui n'est pas un quiz)
LIGNES_QUIZ = frozenset({'POSITIONNEMENT', 'EVALUATION'})


def controler_element_attendu(code, attente, element, debut):
    """Élément du bon type pour une ligne du plan : document ou fichier importé (ligne document), quiz (lignes
    LIGNES_QUIZ), questionnaire (autres lignes) ; 400 ELEMENT_INCOMPATIBLE « <debut> attend un … » sinon."""
    quiz = code in LIGNES_QUIZ
    quoi = 'quiz' if quiz else {_Q: 'questionnaire', _D: 'document'}[attente]
    accepte = element['type'] in TYPES_ACCEPTES[attente] and (
        attente != _Q or reference_est_quiz(element['reference']) == quiz)
    if not accepte:
        raise ErreurMetier('ELEMENT_INCOMPATIBLE', f'{debut} attend un {quoi}.')


def date_conseillee(ligne, session):
    """Date conseillée de la ligne : début ou fin de la session, plus le décalage."""
    base = session.date_debut if ligne.base == DEBUT else session.date_fin
    return base + timedelta(days=ligne.decalage)


def depassee(jour, heure, maintenant=None):
    """Date et heure déjà passées (heure de Paris)."""
    return datetime.combine(jour, heure, tzinfo=PARIS) <= (maintenant or maintenant_paris())


def date_proposee(jour, heure, maintenant=None):
    """Date conseillée déjà passée : l'envoi est proposé pour le lendemain à 09:00 ; sinon la date conseillée."""
    maintenant = maintenant or maintenant_paris()
    if depassee(jour, heure, maintenant):
        return maintenant.date() + timedelta(days=1), NEUF_HEURES
    return jour, heure


def _au_lendemain_si_passe(envoi, maintenant):
    """Date de l'envoi déjà passée : lendemain à 09:00, report automatique (pas une date choisie) ; les rappels non lus
    de l'ancienne date sont retirés (SCRUM-203). Rend les champs modifiés."""
    if not depassee(envoi.date_envoi, envoi.heure_envoi, maintenant):
        return []
    envoi.date_envoi, envoi.heure_envoi = date_proposee(envoi.date_envoi, envoi.heure_envoi, maintenant)
    envoi.date_programmation, envoi.date_choisie, envoi.reporte_lendemain = maintenant, False, True
    envoi.notifications.filter(lue=False).delete()
    return ['date_envoi', 'heure_envoi', 'date_programmation', 'date_choisie', 'reporte_lendemain']


# SCRUM-32 : un envoi annulé (session annulée) ne se débloque jamais
PARTIS_OU_ANNULES = (Envoi.Statut.ENVOYE, Envoi.Statut.ANNULE)


def repere(jour, session):
    """« J-30 » avant la formation, « Jour 3 » pendant, « J+1 » après (comme la frise)."""
    if jour < session.date_debut:
        return f'J-{(session.date_debut - jour).days}'
    if jour <= session.date_fin:
        return f'Jour {(jour - session.date_debut).days + 1}'
    return f'J+{(jour - session.date_fin).days}'


def destinataires_par_categorie(session):
    """{catégorie : [(catégorie d'envoi, objet, nom, e-mail)]} des personnes de la session. Entreprises : celles des
    apprenants inscrits (comme l'onglet Entreprises) ; particuliers : apprenants sans entreprise cliente."""
    resultat = {ENTREPRISE: [], APPRENANT: [], PARTICULIER: []}
    vues = set()
    for a in session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'pk'):
        personne = (Categorie.APPRENANT, a, f'{a.prenom} {a.nom}', (a.email or '').strip())
        resultat[APPRENANT].append(personne)
        e = a.entreprise_cliente
        if e is None:
            resultat[PARTICULIER].append(personne)
        elif e.pk not in vues:
            vues.add(e.pk)
            resultat[ENTREPRISE].append((Categorie.ENTREPRISE, e, e.raison_sociale, email_entreprise(e)))
    return resultat


def _destinataires_ligne(categories, par_categorie):
    """Destinataires des catégories de la ligne, sans doublon (un particulier est aussi un apprenant)."""
    retenus, cles = [], set()
    for categorie in categories:
        for categorie_envoi, objet, nom, email in par_categorie[categorie]:
            if (categorie_envoi, objet.pk) not in cles:
                cles.add((categorie_envoi, objet.pk))
                retenus.append((categorie_envoi, objet, nom, email))
    return retenus


def motif_blocage(categories, par_categorie):
    """« Aucune entreprise dans la session » si aucun destinataire de la ligne n'existe (décision BA : une ligne qui a
    plusieurs types de destinataires part à ceux qui existent) ; '' sinon."""
    if any(par_categorie[c] for c in categories):
        return ''
    return MOTIFS_BLOCAGE[categories[0]]


def _ecrire_destinataires(envoi, retenus):
    EnvoiDestinataire.objects.bulk_create(
        EnvoiDestinataire(envoi=envoi, categorie=categorie, nom=nom, email=email,
                          interlocuteur=interlocuteur_destinataire(categorie, objet, email),
                          **{categorie.lower(): objet})
        for categorie, objet, nom, email in retenus)


class PlanTypeService:
    @staticmethod
    def proposer(utilisateur, session_id, maintenant=None):
        """GET /sessions/<id>/plan/ : (session, lignes du plan type) avec leur date calculée, le nombre de destinataires
        par catégorie et le motif de blocage éventuel. 404 SESSION_INTROUVABLE (autre centre)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        par_categorie = destinataires_par_categorie(session)
        lignes = []
        for ligne in PLAN_TYPE:
            conseillee = date_conseillee(ligne, session)
            jour, heure = date_proposee(conseillee, ligne.heure, maintenant)
            lignes.append({
                'code': ligne.code, 'nom': ligne.nom, 'attente': ligne.attente, 'mode': ligne.mode,
                'categories': [{'categorie': c, 'libelle': LIBELLES_CATEGORIE[c], 'nombre': len(par_categorie[c])}
                               for c in ligne.categories],
                'date_conseillee': conseillee, 'heure_conseillee': ligne.heure, 'repere': repere(conseillee, session),
                'depassee': depassee(conseillee, ligne.heure, maintenant), 'date': jour, 'heure': heure,
                'motif_blocage': motif_blocage(ligne.categories, par_categorie),
            })
        return session, lignes

    @staticmethod
    def _controler_lignes(utilisateur, session, lignes):
        """Lignes choisies : codes connus, une seule fois, date à venir, fichier du bon type (document ou fichier
        importé pour une ligne document, questionnaire pour une ligne questionnaire). 400 sinon, rien n'est créé."""
        if not lignes:
            raise ErreurMetier('PLAN_VIDE', 'Cochez au moins un envoi.')
        codes = [ligne['code'] for ligne in lignes]
        if len(set(codes)) != len(codes) or any(code not in LIGNES for code in codes):
            raise ErreurMetier('LIGNE_INCONNUE', 'Un envoi choisi ne fait pas partie du plan type.')
        controlees = []
        for choisie in lignes:
            ligne = LIGNES[choisie['code']]
            controler_a_venir(choisie['date'], choisie['heure'])
            element = choisie.get('element')
            if element is not None:
                controler_element_attendu(ligne.code, ligne.attente, element, f'« {ligne.nom} »')
                element = envoi_service._element(utilisateur, element['type'], element['reference'], None, session)
            controlees.append((ligne, choisie['date'], choisie['heure'], element))
        return controlees

    @staticmethod
    def _date_changee(ligne, session, jour, heure, maintenant):
        """SCRUM-198 : date changée dans la fenêtre du plan type (pas la date proposée, report au lendemain compris)."""
        return (jour, heure) != date_proposee(date_conseillee(ligne, session), ligne.heure, maintenant)

    def creer(self, utilisateur, session_id, lignes, maintenant=None):
        """POST /sessions/<id>/plan/ : crée un envoi par ligne cochée, avec ou sans fichier ; destinataires selon les
        catégories de la ligne (bloqué s'il n'y en a aucun). 409 PLAN_DEJA_CREE si la session a déjà des envois (fenêtre
        réservée aux sessions sans envoi), 404 SESSION_INTROUVABLE (autre centre). Rend la liste des envois créés."""
        session = session_service._session_du_centre(utilisateur, session_id)
        controlees = self._controler_lignes(utilisateur, session, lignes)
        par_categorie = destinataires_par_categorie(session)
        programmation = maintenant or maintenant_paris()
        with transaction.atomic():
            if Envoi.objects.select_for_update().filter(session=session).exists():
                raise ErreurMetier('PLAN_DEJA_CREE', 'Cette session a déjà des envois : rechargez la page.', 409)
            crees = []
            for ligne, jour, heure, element in controlees:
                conseillee, choisie = date_conseillee(ligne, session), self._date_changee(ligne, session, jour, heure,
                                                                                          programmation)
                envoi = Envoi.objects.create(
                    session=session, date_envoi=jour, heure_envoi=heure, mode=ligne.mode, cree_par=utilisateur,
                    date_programmation=programmation, code_plan=ligne.code, nom_plan=ligne.nom, attente=ligne.attente,
                    categories_plan=','.join(ligne.categories), motif_blocage=motif_blocage(ligne.categories, par_categorie),
                    date_conseillee=conseillee, heure_conseillee=ligne.heure, date_choisie=choisie,
                    # date proposée au lendemain 09:00 parce que la date conseillée était passée
                    reporte_lendemain=not choisie and depassee(conseillee, ligne.heure, programmation))
                if element is not None:
                    envoi_service._ecrire_contenu(envoi, [element], [])
                _ecrire_destinataires(envoi, _destinataires_ligne(ligne.categories, par_categorie))
                crees.append(envoi.pk)
        return list(Envoi.objects.filter(pk__in=crees).prefetch_related('elements', 'destinataires'))

    @staticmethod
    def debloquer(session, maintenant=None):
        """Envois bloqués de la session (pas encore partis) dont un destinataire existe maintenant : ils reçoivent les
        destinataires de leur ligne et se débloquent ; leur date déjà passée, ils sont reprogrammés au lendemain à 09:00
        (même règle qu'à la création du plan type, « date conseillée dépassée »). Rend le nombre d'envois débloqués."""
        bloques = list(session.envois.exclude(motif_blocage='').exclude(statut__in=PARTIS_OU_ANNULES))
        if not bloques:
            return 0
        maintenant = maintenant or maintenant_paris()
        par_categorie = destinataires_par_categorie(session)
        debloques = 0
        with transaction.atomic():
            for envoi in bloques:
                categories = tuple(c for c in envoi.categories_plan.split(',') if c in LIBELLES_CATEGORIE)
                retenus = _destinataires_ligne(categories, par_categorie)
                if retenus:
                    _ecrire_destinataires(envoi, retenus)
                    envoi.motif_blocage = ''
                    envoi.save(update_fields=['motif_blocage', *_au_lendemain_si_passe(envoi, maintenant)])
                    debloques += 1
        return debloques

    def debloquer_tous(self):
        """Planificateur : débloque les envois des sessions qui ont maintenant un destinataire (une entreprise ajoutée
        à la fiche d'un apprenant, par exemple)."""
        sessions = {e.session for e in Envoi.objects.exclude(motif_blocage='').exclude(statut__in=PARTIS_OU_ANNULES)
                    .select_related('session')}
        return sum(self.debloquer(s) for s in sessions)

    @staticmethod
    def ajouter_element(utilisateur, session_id, envoi_id, element, jour=None, heure=None):
        """POST /sessions/<id>/envois/<envoi>/element : ajoute le fichier ou le questionnaire d'un envoi qui l'attend.
        Date déjà passée : une nouvelle date à venir est obligatoire (décision BA ; 400 DATE_PASSEE sinon) ; une date
        donnée remplace celle de l'envoi. 409 ENVOI_COMPLET (il a déjà son fichier) / ENVOI_DEJA_PARTI, 400
        ELEMENT_INCOMPATIBLE, ELEMENT_INTROUVABLE, règles convention / contrat, 404 SESSION_INTROUVABLE,
        ENVOI_INTROUVABLE."""
        session = session_service._session_du_centre(utilisateur, session_id)
        envoi = envoi_service._pas_encore_parti(envoi_service._envoi_de_la_session(session, envoi_id))
        if not envoi.attente or envoi.elements.exists():
            raise ErreurMetier('ENVOI_COMPLET', 'Cet envoi a déjà son fichier : rechargez la page.', 409)
        controler_element_attendu(envoi.code_plan, envoi.attente, element, 'Cet envoi')
        jour, heure = (jour, heure) if jour is not None and heure is not None else (envoi.date_envoi, envoi.heure_envoi)
        controler_a_venir(jour, heure)
        choisi = envoi_service._element(utilisateur, element['type'], element['reference'], envoi, session)
        retenus = [((d.categorie, None), getattr(d, d.categorie.lower()), d.nom, d.email)
                   for d in envoi.destinataires.select_related('apprenant', 'entreprise', 'formateur')]
        envoi_service._controler_convention_contrat([choisi], retenus)
        with transaction.atomic():
            if (jour, heure) != (envoi.date_envoi, envoi.heure_envoi):
                envoi.notifications.filter(lue=False).delete()  # SCRUM-203 : les rappels suivent la nouvelle date
                envoi.date_envoi, envoi.heure_envoi, envoi.date_programmation = jour, heure, maintenant_paris()
                envoi.statut, envoi.motif_non_envoi, envoi.reporte_lendemain = Envoi.Statut.PROGRAMME, '', False
                envoi.save(update_fields=['date_envoi', 'heure_envoi', 'date_programmation', 'statut',
                                          'motif_non_envoi', 'reporte_lendemain'])
            envoi_service._ecrire_contenu(envoi, [choisi], [])
        return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)

    @staticmethod
    def decaler(utilisateur, session_id, decalages):
        """SCRUM-198 : POST /sessions/<id>/envois/decaler {envois: [{id, date, heure}]} après un changement des dates
        de la session : chaque envoi coché prend sa nouvelle date (choisie dans la fenêtre), en gardant son état
        (« Document à ajouter », « Bloqué ») ; ses rappels (SCRUM-203) suivent la nouvelle date. Les dates conseillées
        des envois du plan type non partis suivent les nouvelles dates de la session, même si aucun envoi n'est
        décalé (« Ne rien décaler »). 400 DATE_PASSEE / ENVOI_EN_DOUBLE, 404 SESSION_INTROUVABLE / ENVOI_INTROUVABLE,
        409 ENVOI_DEJA_PARTI ; rien n'est modifié si un contrôle échoue. Rend les envois de la session."""
        session = session_service._session_du_centre(utilisateur, session_id)
        ids = [d['id'] for d in decalages]
        if len(set(ids)) != len(ids):
            raise ErreurMetier('ENVOI_EN_DOUBLE', 'Un envoi est présent deux fois : rechargez la page.')
        controles = []
        for d in decalages:
            envoi = envoi_service._pas_encore_parti(envoi_service._envoi_de_la_session(session, d['id']))
            controler_a_venir(d['date'], d['heure'])
            controles.append((envoi, d['date'], d['heure'], d.get('date_choisie', envoi.date_choisie)))
        programmation = maintenant_paris()
        with transaction.atomic():
            for envoi, jour, heure, choisie in controles:
                if (jour, heure, choisie) == (envoi.date_envoi, envoi.heure_envoi, envoi.date_choisie):
                    continue
                if (jour, heure) != (envoi.date_envoi, envoi.heure_envoi):
                    envoi.notifications.filter(lue=False).delete()  # SCRUM-203 : les rappels suivent la nouvelle date
                    envoi.date_programmation, envoi.reporte_lendemain = programmation, False
                    envoi.statut, envoi.motif_non_envoi = Envoi.Statut.PROGRAMME, ''
                envoi.date_envoi, envoi.heure_envoi, envoi.date_choisie = jour, heure, choisie
                envoi.save(update_fields=['date_envoi', 'heure_envoi', 'date_programmation', 'statut',
                                          'motif_non_envoi', 'date_choisie', 'reporte_lendemain'])
            for envoi in session.envois.exclude(statut=Envoi.Statut.ENVOYE).filter(code_plan__in=LIGNES):
                envoi.date_conseillee = date_conseillee(LIGNES[envoi.code_plan], session)
                envoi.save(update_fields=['date_conseillee'])
        return envoi_service.lister(utilisateur, session_id)


plan_type_service = PlanTypeService()


def envoi_pret(envoi):
    """Un envoi part seulement s'il a son fichier et n'est pas bloqué (SCRUM-202)."""
    return not envoi.motif_blocage and envoi.elements.exists()
