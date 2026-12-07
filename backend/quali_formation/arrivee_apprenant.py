"""SCRUM-199 « Apprenant ajouté ou retiré en cours de route » (couche service).

Ajout : les envois du plan type déjà partis sont proposés (« Déjà envoyés aux autres » : envoyés à lui seul maintenant,
même si l'envoi d'origine a eu un échec) et ceux à venir aussi (il est ajouté aux destinataires) ; « Plus tard » ne fait
rien. Envois créés à la main : déjà partis -> rien ne part, rappel « À envoyer vous-même » jusqu'au clic sur « C'est
envoyé avec « Envoyer » dans la fenêtre Destinataires (lui, et son entreprise si elle était destinataire et ne l'a pas
reçu) ; à venir -> il est ajouté dès l'inscription. Une date changée pour lui crée un envoi à part pour lui seul.
Règles des SCRUM-175 et 230 : salarié -> la convention va à son entreprise (rien si elle l'a déjà reçue), pas de contrat ;
particulier -> contrat, pas de convention. Pas de nouvelle table : il devient un destinataire de l'envoi d'origine.

Retrait : il est retiré de tous les envois à venir, son entreprise aussi si elle n'a plus d'apprenant dans la session.
Envoi du plan type devenu sans destinataire : « Bloqué » (SCRUM-202, se débloque à la prochaine inscription) ; envoi à part
ou créé à la main qui n'avait que lui : supprimé. Ce qu'il a déjà reçu reste dans l'historique.
"""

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
    retenus, notes = [], []
    lui = APPRENANT in categories or (PARTICULIER in categories and entreprise is None)
    if lui and not (convention and entreprise is None):
        retenus.append((Categorie.APPRENANT, apprenant))
    if ENTREPRISE in categories and entreprise is not None:
        if (Categorie.ENTREPRISE, entreprise.pk) not in presents:
            retenus.append((Categorie.ENTREPRISE, entreprise))
        elif retenus:
            notes.append(f'Son entreprise {entreprise.raison_sociale} '
                         f'{"l’a déjà reçu." if parti else "le reçoit déjà."}')
        else:
            accord = 'e' if convention else ''
            notes.append(f'Déjà reçu{accord} par son entreprise {entreprise.raison_sociale} : rien à envoyer.')
            return [], ' '.join(notes)
    if not retenus:
        return None
    echecs = sum(1 for d in envoi.destinataires.all() if d.statut == DStatut.ECHEC)
    if parti and echecs:
        notes.insert(0, f'Envoyé aux autres avec {echecs} échec{"s" if echecs > 1 else ""} : envoyé quand même à '
                        f'{apprenant.prenom}.')
    return retenus, ' '.join(notes)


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
    partis, a_envoyer, a_venir = [], [], []
    with transaction.atomic():
        for envoi in envois:
            parti = envoi.statut == Envoi.Statut.ENVOYE
            if not parti and envoi.motif_blocage:
                continue  # SCRUM-202 : se débloque tout seul avec ses destinataires
            trouve = cibles(envoi, apprenant, parti)
            if trouve is None:
                continue
            retenus, note = trouve
            if not parti and not retenus:
                continue  # son entreprise le reçoit déjà : rien à ajouter
            if envoi.code_plan:
                (partis if parti else a_venir).append(_ligne(envoi, retenus, note, parti))
            elif parti:
                if retenus:
                    _ecrire(envoi, retenus, DStatut.A_ENVOYER, ajoute_apres=True)
                    a_envoyer.append(_ligne(envoi, retenus, note, True))
            elif retenus:
                _ecrire(envoi, retenus)
                a_venir.append({**_ligne(envoi, retenus, note, False), 'ajoute': True})
    entreprise = apprenant.entreprise_cliente
    convention_recue = entreprise is not None and any(
        e.statut == Envoi.Statut.ENVOYE and TypeModele.CONVENTION in _types(e)
        and (Categorie.ENTREPRISE, entreprise.pk) in _presents(e) for e in envois)
    contrats = any(_types(e) & {TypeModele.CONVENTION, TypeModele.CONTRAT} for e in envois)
    return {'apprenant': {'id': apprenant.pk, 'prenom': apprenant.prenom, 'nom': apprenant.nom,
                          'entreprise': entreprise.raison_sociale if entreprise else ''},
            'convention_contrat': contrats, 'convention_recue': convention_recue,
            'partis': partis, 'a_envoyer': a_envoyer, 'a_venir': a_venir}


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
        heure_conseillee=envoi.heure_conseillee, date_choisie=True)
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
        partis = []
        for envoi_id in envoyer:
            envoi = envoi_service._envoi_de_la_session(session, envoi_id)
            if envoi.statut != Envoi.Statut.ENVOYE or not envoi.code_plan:
                raise ErreurMetier('ENVOI_PAS_PARTI', 'Cet envoi n’est pas encore parti : rechargez la page.', 409)
            partis.append(envoi)
        venir = []
        for d in a_venir:
            envoi = envoi_service._pas_encore_parti(envoi_service._envoi_de_la_session(session, d['id']))
            change = (d['date'], d['heure']) != (envoi.date_envoi, envoi.heure_envoi)
            if change:
                controler_a_venir(d['date'], d['heure'])
            venir.append((envoi, d['date'], d['heure'], change))
        ajoutes = 0
        with transaction.atomic():
            for envoi, jour, heure, change in venir:
                trouve = cibles(envoi, apprenant, False)
                if trouve and trouve[0]:
                    _ecrire(envoi, trouve[0])
                if change:
                    _a_part(envoi, apprenant, jour, heure, utilisateur)
                ajoutes += 1
            lignes = []
            for envoi in partis:
                trouve = cibles(envoi, apprenant, True)
                if trouve and trouve[0]:
                    lignes.append((envoi, _ecrire(envoi, trouve[0], ajoute_apres=True)))
        recus = sum(1 for envoi, ajout in lignes if _envoyer_a_lui(envoi, ajout))
        return {'recus': recus, 'ajoutes': ajoutes}

    @staticmethod
    def _effets_retrait(session, apprenant):
        """(effets du retrait, lignes à retirer, envois à bloquer {envoi: motif}, envois à supprimer)."""
        restants = [a for a in session.apprenants.select_related('entreprise_cliente') if a.pk != apprenant.pk]
        entreprise = apprenant.entreprise_cliente
        quitte = entreprise is not None and not any(a.entreprise_cliente_id == entreprise.pk for a in restants)
        par_categorie = destinataires_par_categorie(session)
        par_categorie[APPRENANT] = [p for p in par_categorie[APPRENANT] if p[1].pk != apprenant.pk]
        par_categorie[PARTICULIER] = [p for p in par_categorie[PARTICULIER] if p[1].pk != apprenant.pk]
        if quitte:
            par_categorie[ENTREPRISE] = [p for p in par_categorie[ENTREPRISE] if p[1].pk != entreprise.pk]
        a_retirer, a_bloquer, a_supprimer = [], {}, []
        envois_lui = envois_entreprise = recus = 0
        for envoi in session.envois.prefetch_related('destinataires'):
            lignes = list(envoi.destinataires.all())
            lui = [d for d in lignes if d.categorie == Categorie.APPRENANT and d.apprenant_id == apprenant.pk]
            sienne = [d for d in lignes if quitte and d.categorie == Categorie.ENTREPRISE
                      and d.entreprise_id == entreprise.pk]
            if envoi.statut == Envoi.Statut.ENVOYE:
                a_retirer += [d.pk for d in lui + sienne if d.statut == DStatut.A_ENVOYER]  # rappel sans objet
                recus += any(d.statut != DStatut.A_ENVOYER for d in lui)
                continue
            envois_lui += bool(lui)
            envois_entreprise += bool(sienne)
            if not (lui or sienne):
                continue
            a_retirer += [d.pk for d in lui + sienne]
            if len(lui) + len(sienne) < len(lignes):
                continue
            categories = tuple(c for c in envoi.categories_plan.split(',') if c in par_categorie)
            motif = motif_blocage(categories, par_categorie) if envoi.code_plan and categories else ''
            if motif:
                a_bloquer[envoi.pk] = motif
            else:
                a_supprimer.append(envoi.pk)
        effets = {'envois': envois_lui, 'supprimes': len(a_supprimer), 'bloques': len(a_bloquer), 'recus': recus,
                  'entreprise': ({'nom': entreprise.raison_sociale, 'envois': envois_entreprise}
                                 if quitte and envois_entreprise else None)}
        return effets, a_retirer, a_bloquer, a_supprimer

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
