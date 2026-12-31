"""SCRUM-199 « Apprenant ajouté ou retiré en cours de route » (couche service).

Ajout : les envois du plan type déjà partis sont proposés (« Déjà envoyés aux autres » : envoyés à lui seul maintenant,
même si l'envoi d'origine a eu un échec) et ceux à venir aussi (il est ajouté aux destinataires) ; « Plus tard » ne fait
rien. Envois créés à la main : déjà partis -> rien ne part, rappel « À envoyer vous-même » jusqu'au clic sur « C'est
envoyé avec « Envoyer » dans la fenêtre Destinataires (lui, et son entreprise si elle était destinataire et ne l'a pas
reçu) ; à venir -> il est ajouté dès l'inscription. Une date changée pour lui crée un envoi à part pour lui seul (envois créés à la main : dès le « Valider » de la petite
fenêtre « Date d'envoi », un nouveau changement met à jour son envoi à part ; plan type : au « Valider » de la fenêtre) ; un apprenant inscrit ensuite n'est jamais ajouté à un
envoi à part (il l'est à l'envoi d'origine, s'il est à venir).
Règles des SCRUM-175 et 230 : salarié -> la convention va à son entreprise (rien si elle l'a déjà reçue), pas de contrat ;
particulier -> contrat, pas de convention. Pas de nouvelle table : il devient un destinataire de l'envoi d'origine.

Retrait : il est retiré de tous les envois à venir, son entreprise aussi si elle n'a plus d'apprenant dans la session.
Envoi du plan type devenu sans destinataire : « Bloqué » (SCRUM-202, se débloque à la prochaine inscription) ; envoi à part
ou créé à la main qui n'avait que lui : supprimé. Ce qu'il a déjà reçu reste dans l'historique.
"""

from dataclasses import dataclass, field

from django.db import transaction
from django.utils import timezone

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
    FichierImporte,
    TypeModele,
)
from quali_formation.plan_type import (
    APPRENANT,
    ENTREPRISE,
    PARTICULIER,
    destinataires_par_categorie,
    motif_blocage,
)
from quali_formation.services import ErreurMetier, email_entreprise, session_service

DStatut = EnvoiDestinataire.Statut


def nom_envoi(envoi):
    return envoi.nom_plan or ' + '.join(e.nom for e in envoi.elements.all()) or 'Envoi'


def _nom(apprenant):
    return f'{apprenant.prenom} {apprenant.nom}'


def _types(envoi):
    """Documents types de l'envoi ; un envoi du plan type sans fichier compte selon sa ligne (convention, contrat)."""
    types = {e.reference for e in envoi.elements.all() if e.type == EnvoiElement.Type.DOCUMENT}
    if envoi.code_plan in (TypeModele.CONVENTION, TypeModele.CONTRAT):
        types.add(envoi.code_plan)
    return types


def _categories(envoi):
    """Catégories de destinataires de l'envoi : celles de sa ligne (plan type), sinon celles de ses destinataires."""
    if envoi.code_plan:
        return set(envoi.categories_plan.split(','))
    return {d.categorie for d in envoi.destinataires.all()} & {Categorie.APPRENANT, Categorie.ENTREPRISE}


def _presents(envoi):
    return {(d.categorie, d.apprenant_id or d.entreprise_id or d.formateur_id) for d in envoi.destinataires.all()}


def cibles(envoi, apprenant, parti):
    """([(catégorie, objet)] à ajouter pour lui, note) ou None si l'envoi ne le concerne pas (déjà destinataire,
    contrat pour un salarié, convention pour un particulier, autre public). Liste vide : son entreprise a déjà reçu
    l'envoi, rien à envoyer."""
    presents = _presents(envoi)
    if (Categorie.APPRENANT, apprenant.pk) in presents:
        return None
    categories, types = _categories(envoi), _types(envoi)
    entreprise = apprenant.entreprise_cliente
    contrat, convention = TypeModele.CONTRAT in types, TypeModele.CONVENTION in types
    if contrat and entreprise is not None:
        return None  # SCRUM-230 : un salarié ne reçoit pas de contrat de formation
    retenus = [(Categorie.APPRENANT, apprenant)] if _lui_recoit(categories, entreprise, convention) else []
    notes = []
    if ENTREPRISE in categories and entreprise is not None:
        deja = (Categorie.ENTREPRISE, entreprise.pk) in presents
        if deja and not retenus:
            accord = 'e' if convention else ''
            return [], f'Déjà reçu{accord} par son entreprise {entreprise.raison_sociale} : rien à envoyer.'
        notes = _avec_entreprise(retenus, entreprise, deja, parti)
    if not retenus:
        return None
    return retenus, ' '.join(_note_echecs(envoi, apprenant, parti) + notes)


def _avec_entreprise(retenus, entreprise, deja, parti):
    """Son entreprise est ajoutée si elle n'est pas déjà destinataire ; sinon une note le dit."""
    if not deja:
        retenus.append((Categorie.ENTREPRISE, entreprise))
        return []
    return [f'Son entreprise {entreprise.raison_sociale} {"l’a déjà reçu." if parti else "le reçoit déjà."}']


def _lui_recoit(categories, entreprise, convention):
    """L'apprenant lui-même est destinataire : apprenants, ou particuliers s'il n'a pas d'entreprise (pas de convention
    pour un particulier)."""
    lui = APPRENANT in categories or (PARTICULIER in categories and entreprise is None)
    return lui and not (convention and entreprise is None)


def _note_echecs(envoi, apprenant, parti):
    echecs = sum(1 for d in envoi.destinataires.all() if d.statut == DStatut.ECHEC) if parti else 0
    if not echecs:
        return []
    return [f'Envoyé aux autres avec {echecs} échec{"s" if echecs > 1 else ""} : envoyé quand même à {apprenant.prenom}.']


def _pour(retenus):
    return ' · '.join(objet.raison_sociale if c == Categorie.ENTREPRISE else _nom(objet) for c, objet in retenus)


def _ecrire(envoi, retenus, statut='', ajoute_apres=False):
    lignes = []
    for categorie, objet in retenus:
        email = email_entreprise(objet) if categorie == Categorie.ENTREPRISE else (objet.email or '').strip()
        nom = objet.raison_sociale if categorie == Categorie.ENTREPRISE else _nom(objet)
        lignes.append(EnvoiDestinataire(envoi=envoi, categorie=categorie, nom=nom, email=email, statut=statut,
                                        interlocuteur=interlocuteur_destinataire(categorie, objet, email),
                                        ajoute_apres=ajoute_apres, **{categorie.lower(): objet}))
    return EnvoiDestinataire.objects.bulk_create(lignes)


def _depart(envoi):
    moment = envoi.date_envoi_reelle
    jour = timezone.localtime(moment, PARIS).date() if moment else envoi.date_envoi
    return jour.isoformat()


def _questionnaire(envoi):
    return envoi.attente == Envoi.Attente.QUESTIONNAIRE or any(
        e.type == EnvoiElement.Type.QUESTIONNAIRE for e in envoi.elements.all())


def _ligne(envoi, retenus, note, parti):
    ligne = {'id': envoi.pk, 'nom': nom_envoi(envoi), 'date': envoi.date_envoi.isoformat(),
             'heure': envoi.heure_envoi.strftime('%H:%M'), 'mode': envoi.mode, 'plan': bool(envoi.code_plan),
             'questionnaire': _questionnaire(envoi), 'pour': _pour(retenus), 'note': note, 'possible': bool(retenus)}
    if parti:
        ligne['envoye_le'] = _depart(envoi)
    return ligne


def arrivee(session, apprenant):
    """À l'inscription d'un apprenant : rappel « À envoyer vous-même » sur les envois créés à la main déjà partis, ajout
    aux envois créés à la main à venir ; rend ce que la fenêtre « Que doit recevoir … ? » propose."""
    envois = list(session.envois.prefetch_related('elements', 'destinataires').order_by('date_envoi', 'heure_envoi', 'id'))
    listes = {'partis': [], 'a_envoyer': [], 'a_venir': []}
    with transaction.atomic():
        for envoi in envois:
            _classer(envoi, apprenant, listes)
    entreprise = apprenant.entreprise_cliente
    contrats = any(_types(e) & {TypeModele.CONVENTION, TypeModele.CONTRAT} for e in envois)
    return {'apprenant': {'id': apprenant.pk, 'prenom': apprenant.prenom, 'nom': apprenant.nom,
                          'entreprise': entreprise.raison_sociale if entreprise else ''},
            'convention_contrat': contrats, 'convention_recue': _convention_recue(envois, entreprise), **listes}


def _classer(envoi, apprenant, listes):
    """Range un envoi dans la fenêtre « Que doit recevoir … ? » ; envoi créé à la main : rappel (déjà parti) ou ajout
    immédiat (à venir)."""
    if envoi.a_part:
        return  # créé pour un autre apprenant : le nouveau suit l'envoi d'origine
    if any(e.type == EnvoiElement.Type.FACTURE for e in envoi.elements.all()):
        return  # SCRUM-290 : facture envoyée à son client, rien à envoyer au nouvel apprenant
    parti = envoi.statut == Envoi.Statut.ENVOYE
    if not parti and envoi.motif_blocage:
        return  # SCRUM-202 : se débloque tout seul avec ses destinataires
    trouve = cibles(envoi, apprenant, parti)
    if trouve is None:
        return
    retenus, note = trouve
    if not retenus and (not parti or not envoi.code_plan):
        return  # son entreprise le reçoit (ou l'a reçu) déjà : rien à ajouter
    if envoi.code_plan:
        listes['partis' if parti else 'a_venir'].append(_ligne(envoi, retenus, note, parti))
    elif parti:
        _ecrire(envoi, retenus, DStatut.A_ENVOYER, ajoute_apres=True)
        listes['a_envoyer'].append(_ligne(envoi, retenus, note, True))
    else:
        _ecrire(envoi, retenus)
        listes['a_venir'].append({**_ligne(envoi, retenus, note, False), 'ajoute': True})


def _convention_recue(envois, entreprise):
    return entreprise is not None and any(
        e.statut == Envoi.Statut.ENVOYE and TypeModele.CONVENTION in _types(e)
        and (Categorie.ENTREPRISE, entreprise.pk) in _presents(e) for e in envois)


def _inscrit(session, apprenant_id):
    apprenant = session.apprenants.select_related('entreprise_cliente').filter(pk=apprenant_id).first()
    if apprenant is None:
        raise ErreurMetier('APPRENANT_INTROUVABLE', 'Cet apprenant n’est pas inscrit à cette session.', 404)
    return apprenant


def _copier_fichiers(source, copie):
    """Éléments de l'envoi d'origine copiés sur l'envoi à part ; fichier importé dupliqué (rattaché à son envoi)."""
    for e in source.elements.all():
        reference = e.reference
        if e.type == EnvoiElement.Type.FICHIER:
            fichier = FichierImporte.objects.filter(pk=int(e.reference), envoi=source).first()
            if fichier is None:
                continue
            fichier.pk, fichier.envoi = None, copie
            fichier.save()
            reference = str(fichier.pk)
        EnvoiElement.objects.create(envoi=copie, type=e.type, reference=reference, nom=e.nom, ordre=e.ordre)


def _a_part(envoi, apprenant, jour, heure, utilisateur):
    """SCRUM-199 : date changée pour lui : envoi à part pour lui seul (ses lignes y passent), les autres gardent leur
    date. Son entreprise suit s'il est le seul apprenant de cette entreprise parmi les destinataires de l'envoi."""
    copie = Envoi.objects.create(
        session=envoi.session, date_envoi=jour, heure_envoi=heure, mode=envoi.mode, cree_par=utilisateur,
        date_programmation=maintenant_paris(), code_plan=envoi.code_plan, nom_plan=envoi.nom_plan, attente=envoi.attente,
        categories_plan=envoi.categories_plan, date_conseillee=envoi.date_conseillee,
        heure_conseillee=envoi.heure_conseillee, date_choisie=True, a_part=True, origine=envoi)
    _copier_fichiers(envoi, copie)
    lignes = envoi.destinataires.select_related('apprenant')
    a_deplacer = [d.pk for d in lignes if d.categorie == Categorie.APPRENANT and d.apprenant_id == apprenant.pk]
    entreprise = apprenant.entreprise_cliente_id
    collegues = [d for d in lignes if d.categorie == Categorie.APPRENANT and d.apprenant_id != apprenant.pk
                 and d.apprenant is not None and d.apprenant.entreprise_cliente_id == entreprise]
    if entreprise and not collegues:
        a_deplacer += [d.pk for d in lignes if d.categorie == Categorie.ENTREPRISE and d.entreprise_id == entreprise]
    EnvoiDestinataire.objects.filter(pk__in=a_deplacer).update(envoi=copie)
    return copie


def _son_envoi_a_part(envoi, apprenant):
    """Son envoi à part (pas encore parti) venu de cet envoi, ou None."""
    return envoi.envois_a_part.filter(
        destinataires__categorie=Categorie.APPRENANT, destinataires__apprenant=apprenant).exclude(
        statut=Envoi.Statut.ENVOYE).first()


def _cree_a_la_main(session, envoi_id):
    """Envoi créé à la main (pas un envoi à part), pas encore parti ; 409 ENVOI_DU_PLAN_TYPE sinon."""
    envoi = envoi_service._pas_encore_parti(envoi_service._envoi_de_la_session(session, envoi_id))
    if envoi.code_plan or envoi.a_part:
        raise ErreurMetier('ENVOI_DU_PLAN_TYPE', 'Cet envoi se modifie avec « Valider » : rechargez la page.', 409)
    return envoi


def _envoyer_a_lui(envoi, lignes):
    """Expédie l'envoi déjà parti aux seules lignes ajoutées pour lui (mêmes e-mails que la SCRUM-175). Impossible
    (adresse du centre, serveur) : ses lignes sont en échec avec la raison (« Renvoyer » de la SCRUM-208)."""
    from quali_formation import (
        envois_automatiques as auto,  # import ici : il importe le plan type
    )

    cibles_ = EnvoiDestinataire.objects.filter(pk__in=[d.pk for d in lignes])
    try:
        destinataires, pdfs = auto._expedier_tous(auto.preparer(envoi, cibles_))
    except auto.EnvoiImpossible as e:
        cibles_.update(statut=DStatut.ECHEC, motif_echec=e.motif[:255])
        return 0
    except OSError:  # dont SMTPException ; jamais le message du serveur (adresses)
        cibles_.update(statut=DStatut.ECHEC, motif_echec=auto.MOTIF_SERVEUR_REFUS)
        return 0
    auto._enregistrer(destinataires, pdfs)
    auto._apres_depart(envoi, destinataires)
    return sum(1 for d in destinataires if d.statut == DStatut.ENVOYE)


def _parti_du_plan(session, envoi_id):
    envoi = envoi_service._envoi_de_la_session(session, envoi_id)
    if envoi.statut != Envoi.Statut.ENVOYE or not envoi.code_plan:
        raise ErreurMetier('ENVOI_PAS_PARTI', 'Cet envoi n’est pas encore parti : rechargez la page.', 409)
    return envoi


def _a_venir_choisi(session, choix):
    """(envoi à venir, date, heure, date changée) ; une nouvelle date est contrôlée (SCRUM-198)."""
    envoi = envoi_service._pas_encore_parti(envoi_service._envoi_de_la_session(session, choix['id']))
    change = (choix['date'], choix['heure']) != (envoi.date_envoi, envoi.heure_envoi)
    if change:
        controler_a_venir(choix['date'], choix['heure'])
    return envoi, choix['date'], choix['heure'], change


def _ajouter(envoi, apprenant, parti):
    """Lignes écrites pour lui (et son entreprise) sur l'envoi ; [] si rien à ajouter."""
    trouve = None if envoi.a_part else cibles(envoi, apprenant, parti)
    if not trouve or not trouve[0]:
        return []
    return _ecrire(envoi, trouve[0], ajoute_apres=parti)


def _apres_retrait(session, apprenant, entreprise, quitte):
    """Destinataires possibles par catégorie une fois l'apprenant (et son entreprise si elle quitte) retiré."""
    par_categorie = destinataires_par_categorie(session)
    for categorie in (APPRENANT, PARTICULIER):
        par_categorie[categorie] = [p for p in par_categorie[categorie] if p[1].pk != apprenant.pk]
    if quitte:
        par_categorie[ENTREPRISE] = [p for p in par_categorie[ENTREPRISE] if p[1].pk != entreprise.pk]
    return par_categorie


@dataclass
class _Bilan:
    """Ce que le retrait d'un apprenant change aux envois de la session."""
    a_retirer: list = field(default_factory=list)
    a_bloquer: dict = field(default_factory=dict)
    a_supprimer: list = field(default_factory=list)
    envois_lui: int = 0
    envois_entreprise: int = 0
    recus: int = 0


def _retrait_envoi(envoi, lui, sienne, par_categorie, bilan):
    """Envoi à venir : ses lignes sont retirées ; vide, il est bloqué (plan type, SCRUM-202) ou supprimé."""
    bilan.envois_lui += bool(lui)
    bilan.envois_entreprise += bool(sienne)
    if not (lui or sienne):
        return
    bilan.a_retirer += [d.pk for d in lui + sienne]
    if len(lui) + len(sienne) < envoi.nombre_lignes:
        return
    categories = tuple(c for c in envoi.categories_plan.split(',') if c in par_categorie)
    motif = motif_blocage(categories, par_categorie) if envoi.code_plan and categories else ''
    if motif:
        bilan.a_bloquer[envoi.pk] = motif
    else:
        bilan.a_supprimer.append(envoi.pk)


class ArriveeApprenantService:

    @staticmethod
    def valider(utilisateur, session_id, apprenant_id, envoyer, a_venir):
        """POST /sessions/<id>/apprenants/<a>/envois {envoyer: [id], a_venir: [{id, date, heure}]} (« Valider » ou
        « Compris ») : les envois du plan type déjà partis cochés lui sont envoyés maintenant ; il est ajouté aux envois à
        venir cochés, à part si leur date a changé. 400 DATE_PASSEE, ENVOI_EN_DOUBLE ; 404 SESSION_INTROUVABLE,
        APPRENANT_INTROUVABLE, ENVOI_INTROUVABLE ; 409 ENVOI_DEJA_PARTI, ENVOI_PAS_PARTI. Rien n'est modifié si un
        contrôle échoue. Rend {recus, ajoutes}."""
        session = session_service._session_du_centre(utilisateur, session_id)
        apprenant = _inscrit(session, apprenant_id)
        ids = list(envoyer) + [d['id'] for d in a_venir]
        if len(set(ids)) != len(ids):
            raise ErreurMetier('ENVOI_EN_DOUBLE', 'Un envoi est présent deux fois : rechargez la page.')
        partis = [_parti_du_plan(session, envoi_id) for envoi_id in envoyer]
        venir = [_a_venir_choisi(session, d) for d in a_venir]
        with transaction.atomic():
            for envoi, jour, heure, change in venir:
                _ajouter(envoi, apprenant, False)
                if change:
                    _a_part(envoi, apprenant, jour, heure, utilisateur)
            lignes = [(envoi, _ajouter(envoi, apprenant, True)) for envoi in partis]
        recus = sum(1 for envoi, ajout in lignes if ajout and _envoyer_a_lui(envoi, ajout))
        return {'recus': recus, 'ajoutes': len(venir)}

    @staticmethod
    def date_a_part(utilisateur, session_id, apprenant_id, envoi_id, jour, heure):
        """POST /sessions/<id>/apprenants/<a>/envois/<envoi>/date {date, heure} (« Valider » de la petite fenêtre « Date
        d'envoi », envoi créé à la main) : crée tout de suite son envoi à part, ou met à jour celui qu'il a déjà. 400
        DATE_PASSEE ; 404 SESSION_INTROUVABLE, APPRENANT_INTROUVABLE, ENVOI_INTROUVABLE, PAS_DESTINATAIRE ; 409
        ENVOI_DEJA_PARTI, ENVOI_DU_PLAN_TYPE. Rend l'envoi à part."""
        session = session_service._session_du_centre(utilisateur, session_id)
        apprenant = _inscrit(session, apprenant_id)
        envoi = _cree_a_la_main(session, envoi_id)
        controler_a_venir(jour, heure)
        with transaction.atomic():
            a_part = _son_envoi_a_part(envoi, apprenant)
            if a_part is not None:
                a_part.date_envoi, a_part.heure_envoi, a_part.date_programmation = jour, heure, maintenant_paris()
                a_part.save(update_fields=['date_envoi', 'heure_envoi', 'date_programmation'])
                return a_part
            if not envoi.destinataires.filter(categorie=Categorie.APPRENANT, apprenant=apprenant).exists():
                raise ErreurMetier('PAS_DESTINATAIRE', 'Cet apprenant ne fait pas partie de cet envoi : rechargez la page.',
                                   404)
            return _a_part(envoi, apprenant, jour, heure, utilisateur)

    @staticmethod
    def _effets_retrait(session, apprenant):
        """(effets du retrait, lignes à retirer, envois à bloquer {envoi: motif}, envois à supprimer)."""
        restants = [a for a in session.apprenants.select_related('entreprise_cliente') if a.pk != apprenant.pk]
        entreprise = apprenant.entreprise_cliente
        quitte = entreprise is not None and not any(a.entreprise_cliente_id == entreprise.pk for a in restants)
        par_categorie = _apres_retrait(session, apprenant, entreprise, quitte)
        bilan = _Bilan()
        for envoi in session.envois.prefetch_related('destinataires'):
            lignes = list(envoi.destinataires.all())
            envoi.nombre_lignes = len(lignes)
            lui = [d for d in lignes if d.categorie == Categorie.APPRENANT and d.apprenant_id == apprenant.pk]
            sienne = [d for d in lignes if quitte and d.categorie == Categorie.ENTREPRISE
                      and d.entreprise_id == entreprise.pk]
            if envoi.statut != Envoi.Statut.ENVOYE:
                _retrait_envoi(envoi, lui, sienne, par_categorie, bilan)
                continue
            bilan.a_retirer += [d.pk for d in lui + sienne if d.statut == DStatut.A_ENVOYER]  # rappel sans objet
            bilan.recus += any(d.statut != DStatut.A_ENVOYER for d in lui)
        effets = {'envois': bilan.envois_lui, 'supprimes': len(bilan.a_supprimer), 'bloques': len(bilan.a_bloquer),
                  'recus': bilan.recus,
                  'entreprise': ({'nom': entreprise.raison_sociale, 'envois': bilan.envois_entreprise}
                                 if quitte and bilan.envois_entreprise else None)}
        return effets, bilan.a_retirer, bilan.a_bloquer, bilan.a_supprimer

    def apercu_retrait(self, utilisateur, session_id, apprenant_id):
        """GET /sessions/<id>/apprenants/<a>/retrait : ce que le retrait changera aux envois (message de confirmation)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        return self._effets_retrait(session, _inscrit(session, apprenant_id))[0]

    def retirer_des_envois(self, session, apprenant):
        """Au retrait de la session : retiré des envois à venir (son entreprise aussi si elle n'y a plus d'apprenant) ;
        envoi du plan type vide -> « Bloqué », envoi à part ou créé à la main vide -> supprimé. Rend les effets."""
        effets, a_retirer, a_bloquer, a_supprimer = self._effets_retrait(session, apprenant)
        EnvoiDestinataire.objects.filter(pk__in=a_retirer).delete()
        for envoi_id, motif in a_bloquer.items():
            Envoi.objects.filter(pk=envoi_id).update(motif_blocage=motif)
        Envoi.objects.filter(pk__in=a_supprimer).delete()
        return effets

    @staticmethod
    def envoyer_rappel(utilisateur, session_id, envoi_id, destinataire_id):
        """POST …/envois/<envoi>/destinataires/<d>/envoyer (« Envoyer » dans la fenêtre Destinataires) : l'envoi déjà
        parti part à ce destinataire ajouté en cours de route ; le rappel « À envoyer vous-même » disparaît. 400
        ENVOI_IMPOSSIBLE (adresse du centre, serveur, document : rien ne part, le rappel reste), 404
        DESTINATAIRE_INTROUVABLE, 409 PAS_A_ENVOYER. Rend l'envoi."""
        session = session_service._session_du_centre(utilisateur, session_id)
        envoi_service._envoi_de_la_session(session, envoi_id)
        with transaction.atomic():
            envoi = (Envoi.objects.select_for_update(of=('self',))
                     .select_related('session__formation__proprietaire__organisme', 'cree_par').get(pk=envoi_id))
            destinataire = envoi.destinataires.filter(pk=destinataire_id).first()
            if destinataire is None:
                raise ErreurMetier('DESTINATAIRE_INTROUVABLE', 'Destinataire introuvable', 404)
            if destinataire.statut != DStatut.A_ENVOYER:
                raise ErreurMetier('PAS_A_ENVOYER', 'Ce document lui a déjà été envoyé : rechargez la page.', 409)
            from quali_formation import (
                envois_automatiques as auto,  # import ici : il importe le plan type
            )
            try:
                destinataires, pdfs = auto._expedier_tous(auto.preparer(envoi, envoi.destinataires.filter(pk=destinataire.pk)))
            except auto.EnvoiImpossible as e:
                raise ErreurMetier('ENVOI_IMPOSSIBLE', e.motif, 400) from None
            except OSError:  # dont SMTPException ; jamais le message du serveur (adresses)
                raise ErreurMetier('ENVOI_IMPOSSIBLE', auto.MOTIF_SERVEUR_REFUS, 400) from None
            auto._enregistrer(destinataires, pdfs)
            auto._apres_depart(envoi, destinataires)
        return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)


arrivee_apprenant_service = ArriveeApprenantService()
