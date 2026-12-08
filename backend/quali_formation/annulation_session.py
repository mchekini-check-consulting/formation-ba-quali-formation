"""SCRUM-32 « Annuler une session » (couche service).

Menu « ⋯ » de la fiche session -> « Annuler la session » : impossible dès le premier jour de la session (heure de
Paris, même règle que « En cours » dans la liste). Avertissement avec le nombre d'envois non partis ; case « Prévenir
par e-mail » (décochée par défaut) qui propose les apprenants, les entreprises et les formateurs de la session.

À la confirmation : la session passe à « Annulée » (date d'annulation), tous ses envois non partis à « Annulé » (quel
que soit leur état : programmé, Me le rappeler, document à ajouter, bloqué, non envoyé, envoi à part) et leurs rappels
non lus disparaissent. Les envois déjà partis restent dans l'historique. L'e-mail d'annulation part depuis l'adresse du
centre (SCRUM-206) vers les destinataires cochés ; il est gardé comme un envoi de la session (« Annulation de la
session »), avec l'état de chaque destinataire (envoyé ou échec). Ensuite, plus rien ne part et la fiche est en lecture
seule (middleware `SessionAnnuleeMiddleware`).
"""

from django.conf import settings
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import date_fr
from quali_formation.envois import interlocuteur_destinataire, maintenant_paris
from quali_formation.models import Envoi, EnvoiDestinataire, Notification, Session
from quali_formation.services import ErreurMetier, email_entreprise, session_service

Categorie = EnvoiDestinataire.Categorie
DStatut = EnvoiDestinataire.Statut
ANNULEE = Session.Statut.ANNULEE
NOM_ENVOI = 'Annulation de la session'
MOTIF_COMMENCEE = 'Impossible : la session a commencé.'
MOTIF_DEJA_ANNULEE = 'Cette session est déjà annulée.'
OBJET = 'Annulation de la session [Formation] du [Début] au [Fin]'
TEXTE = ('[Bonjour]\n\n'
         'Nous vous informons que la session de formation « [Formation] » prévue du [Début] au [Fin] est annulée.\n\n'
         'Nous restons à votre disposition pour toute question.\n\n'
         'Cordialement,\n[Organisme]')
GROUPES = ((Categorie.APPRENANT, 'apprenants'), (Categorie.ENTREPRISE, 'entreprises'),
           (Categorie.FORMATEUR, 'formateurs'))


def commencee(session):
    """La session a commencé : son premier jour est arrivé (heure de Paris)."""
    return session.date_debut <= maintenant_paris().date()


def motif_refus(session):
    """Raison pour laquelle la session ne peut pas être annulée, ou '' si elle peut l'être."""
    if session.statut == ANNULEE:
        return MOTIF_DEJA_ANNULEE
    return MOTIF_COMMENCEE if commencee(session) else ''


def _non_partis(session):
    return session.envois.exclude(statut__in=(Envoi.Statut.ENVOYE, Envoi.Statut.ANNULE))


def personnes(session):
    """{catégorie : [(objet, nom, e-mail)]} : apprenants (par nom), entreprises de leurs apprenants, formateurs."""
    resultat = {categorie: [] for categorie, _ in GROUPES}
    vues = set()
    for a in session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'pk'):
        resultat[Categorie.APPRENANT].append((a, f'{a.prenom} {a.nom}', (a.email or '').strip()))
        e = a.entreprise_cliente
        if e is not None and e.pk not in vues:
            vues.add(e.pk)
            resultat[Categorie.ENTREPRISE].append((e, e.raison_sociale, email_entreprise(e)))
    resultat[Categorie.ENTREPRISE].sort(key=lambda p: p[1].lower())
    for f in session.formateurs.order_by('nom', 'prenom', 'pk'):
        resultat[Categorie.FORMATEUR].append((f, f'{f.prenom} {f.nom}', (f.email or '').strip()))
    return resultat


def salutation(destinataire):
    """« Bonjour [Prénom], » pour un apprenant ou un formateur ; « Bonjour, » pour une entreprise (décision BA)."""
    personne = destinataire.apprenant or destinataire.formateur
    prenom = personne.prenom.strip() if personne is not None else ''
    return f'Bonjour {prenom},' if prenom else 'Bonjour,'


def objet_et_texte(organisme, session, destinataire):
    valeurs = {'[Bonjour]': salutation(destinataire), '[Formation]': session.formation.intitule,
               '[Début]': date_fr(session.date_debut), '[Fin]': date_fr(session.date_fin),
               '[Organisme]': organisme.raison_sociale}
    objet, texte = OBJET, TEXTE
    for etiquette, valeur in valeurs.items():
        objet, texte = objet.replace(etiquette, valeur), texte.replace(etiquette, valeur)
    return objet, texte


class AnnulationSessionService:

    @staticmethod
    def apercu(utilisateur, session_id):
        """GET /sessions/<id>/annulation : ce que montre l'avertissement : possible ou non (et pourquoi), nombre
        d'envois non partis, destinataires possibles de l'e-mail par groupe. 401, 404 SESSION_INTROUVABLE."""
        session = session_service._session_du_centre(utilisateur, session_id)
        par_categorie = personnes(session)
        return {
            'annulable': not motif_refus(session), 'motif': motif_refus(session),
            'envois': _non_partis(session).count(),
            'destinataires': {cle: [{'id': objet.pk, 'nom': nom, 'email': email}
                                    for objet, nom, email in par_categorie[categorie]] for categorie, cle in GROUPES},
        }

    @staticmethod
    def _destinataires_choisis(session, prevenir, destinataires):
        """[(catégorie, objet, nom, e-mail)] cochés ; 400 AUCUN_DESTINATAIRE, DESTINATAIRE_INCONNU."""
        if not prevenir:
            return []
        if not destinataires:
            raise ErreurMetier('AUCUN_DESTINATAIRE',
                               'Cochez au moins un destinataire, ou décochez « Prévenir par e-mail ».')
        proposes = {(categorie, objet.pk): (categorie, objet, nom, email)
                    for categorie, liste in personnes(session).items() for objet, nom, email in liste}
        choisis = []
        for d in destinataires:
            cle = (d['categorie'], d['id'])
            if cle not in proposes:
                raise ErreurMetier('DESTINATAIRE_INCONNU', 'Un destinataire ne fait plus partie de la session : '
                                   'rechargez la page.')
            if proposes[cle] not in choisis:
                choisis.append(proposes[cle])
        return choisis

    def annuler(self, utilisateur, session_id, prevenir, destinataires):
        """POST /sessions/<id>/annuler {prevenir, destinataires: [{categorie, id}]} (« Annuler la session ») : la
        session et ses envois non partis sont annulés, puis l'e-mail part aux destinataires cochés. 400
        AUCUN_DESTINATAIRE, DESTINATAIRE_INCONNU ; 401 ; 404 SESSION_INTROUVABLE ; 409 SESSION_ANNULEE,
        SESSION_COMMENCEE. Rien n'est modifié si un contrôle échoue. Rend {annules, email} (email : None, ou
        {envoyes, echecs, motif})."""
        session = session_service._session_du_centre(utilisateur, session_id)
        motif = motif_refus(session)
        if motif:
            raise ErreurMetier('SESSION_ANNULEE' if session.statut == ANNULEE else 'SESSION_COMMENCEE', motif, 409)
        choisis = self._destinataires_choisis(session, prevenir, destinataires)
        maintenant = maintenant_paris()
        with transaction.atomic():
            verrou = Session.objects.select_for_update().get(pk=session.pk)
            if verrou.statut == ANNULEE:
                raise ErreurMetier('SESSION_ANNULEE', MOTIF_DEJA_ANNULEE, 409)
            Session.objects.filter(pk=session.pk).update(statut=ANNULEE, date_annulation=maintenant)
            a_annuler = list(_non_partis(session).values_list('pk', flat=True))
            Envoi.objects.filter(pk__in=a_annuler).update(statut=Envoi.Statut.ANNULE)
            Notification.objects.filter(envoi__in=a_annuler, lue=False).delete()  # SCRUM-203 : plus de rappel
            annonce = self._annonce(session, utilisateur, maintenant, choisis) if choisis else None
        return {'annules': len(a_annuler), 'email': self._expedier(annonce) if annonce else None}

    @staticmethod
    def _annonce(session, utilisateur, maintenant, choisis):
        """L'envoi « Annulation de la session » de l'historique, avec ses destinataires."""
        annonce = Envoi.objects.create(
            session=session, date_envoi=maintenant.date(), heure_envoi=maintenant.time().replace(second=0, microsecond=0),
            mode=Envoi.Mode.AUTOMATIQUE, cree_par=utilisateur, date_programmation=maintenant, nom_plan=NOM_ENVOI,
            annulation_session=True)
        EnvoiDestinataire.objects.bulk_create([
            EnvoiDestinataire(envoi=annonce, categorie=categorie, nom=nom, email=email, **{categorie.lower(): objet},
                              interlocuteur=interlocuteur_destinataire(categorie, objet, email))
            for categorie, objet, nom, email in choisis])
        return annonce

    @staticmethod
    def _expedier(annonce):
        """Un e-mail par destinataire, depuis l'adresse du centre (mêmes règles que la SCRUM-175 : adresse manquante
        ou refusée -> échec du destinataire ; adresse du centre ou serveur absents -> « Non envoyé » et sa raison).
        Rend {envoyes, echecs, motif}."""
        from quali_formation import (
            envois_automatiques as auto,  # import ici : il importe le plan type
        )
        organisme = getattr(annonce.session.formation.proprietaire, 'organisme', None)
        destinataires = list(annonce.destinataires.select_related('apprenant', 'formateur', 'entreprise'))
        motif = ''
        try:
            if organisme is None or not organisme.email_envoi:
                raise auto.EnvoiImpossible(auto.MOTIF_ADRESSE_CENTRE)
            if not settings.ENVOI_EMAILS_ACTIF:
                raise auto.EnvoiImpossible(auto.MOTIF_SERVEUR_ABSENT)
            prepares = []
            for d in destinataires:
                d.email = auto.adresse_actuelle(d)
                objet, texte = objet_et_texte(organisme, annonce.session, d)
                email = EmailMessage(objet, texte, from_email=organisme.email_envoi, to=[d.email],
                                     reply_to=[organisme.email_envoi]) if d.email else None
                prepares.append((d, email, []))
            destinataires, _ = auto._expedier_tous(prepares)
            auto._enregistrer(destinataires, [])
            auto._apres_depart(annonce, destinataires)  # SCRUM-208 : notification en cas d'échec
            annonce.statut = Envoi.Statut.ENVOYE
        except auto.EnvoiImpossible as e:
            motif = e.motif
        except OSError:  # dont SMTPException ; jamais le message du serveur (adresses)
            motif = auto.MOTIF_SERVEUR_REFUS
        if motif:
            annonce.statut, annonce.motif_non_envoi = Envoi.Statut.NON_ENVOYE, motif
        annonce.date_envoi_reelle = timezone.now()
        annonce.save(update_fields=['statut', 'motif_non_envoi', 'date_envoi_reelle'])
        envoyes = sum(1 for d in destinataires if d.statut == DStatut.ENVOYE)
        return {'envoyes': envoyes, 'echecs': len(destinataires) - envoyes if not motif else 0, 'motif': motif}


annulation_session_service = AnnulationSessionService()
