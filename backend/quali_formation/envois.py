"""SCRUM-170 « Programmer un envoi depuis l'onglet Documents » : règles métier des envois d'une session (couche
service). Les envois ne sont lus et écrits que pour une session du centre du compte connecté (404 sinon)."""

from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from quali_formation.documents_session import (
    message_contrat_entreprises,
    message_convention_particuliers,
    message_documents_formateurs,
)
from quali_formation.models import (
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    FichierImporte,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    TypeFormulaire,
    TypeModele,
    reference_est_quiz,
)
from quali_formation.reponses import reponse_service
from quali_formation.services import (
    CHAMP_ORGANISME,
    FORMATS_DOCUMENT,
    TAILLE_MAX_DOCUMENT,
    ErreurMetier,
    FormulaireIntrouvable,
    dictionnaire_variables,
    email_entreprise,
    fichier_word,
    formulaire_service,
    session_service,
    variables_du_contenu,
)

Categorie = EnvoiDestinataire.Categorie


def message_sans_email(noms, verbe='programmer'):
    """« 1 destinataire n'a pas d'adresse e-mail : Thomas Petit. Ajoutez son adresse ou décochez-le pour programmer
    l'envoi. » ; au pluriel pour plusieurs destinataires (même texte que l'écran)."""
    if len(noms) == 1:
        return (f'1 destinataire n’a pas d’adresse e-mail : {noms[0]}. '
                f'Ajoutez son adresse ou décochez-le pour {verbe} l’envoi.')
    return (f'{len(noms)} destinataires n’ont pas d’adresse e-mail : {", ".join(noms)}. '
            f'Ajoutez leur adresse ou décochez-les pour {verbe} l’envoi.')


PARIS = ZoneInfo('Europe/Paris')


def envois_prets(requete):
    """SCRUM-202 : seuls les envois qui ont leur fichier et ne sont pas bloqués partent (et ont un rappel)."""
    return requete.filter(Exists(EnvoiElement.objects.filter(envoi=OuterRef('pk'))), motif_blocage='')
MESSAGE_DEJA_PARTI = 'Cet envoi est déjà parti : il ne peut plus être modifié ni supprimé.'
MESSAGE_DATE_PASSEE = 'La date et l’heure de l’envoi doivent être à venir.'


def maintenant_paris():
    """Date et heure actuelles à Paris (heure de référence des envois, demande de la BA)."""
    return timezone.now().astimezone(PARIS)


def controler_a_venir(date_envoi, heure_envoi):
    """Un envoi ne peut être programmé ni modifié à une date et une heure déjà passées (heure de Paris), quel que soit
    le mode : 400 DATE_PASSEE sinon, rien n'est enregistré."""
    if datetime.combine(date_envoi, heure_envoi, tzinfo=PARIS) <= maintenant_paris():
        raise ErreurMetier('DATE_PASSEE', MESSAGE_DATE_PASSEE)


# SCRUM-205 : fichiers importés pour un envoi (mêmes formats et taille que les documents des formateurs)
MESSAGE_FICHIER_TROP_GROS = 'Ce fichier dépasse 10 Mo.'
MESSAGE_FORMAT_REFUSE = 'Format non accepté. Utilisez un PDF, un Word ou une image.'
FORMATS_WORD = ('doc', 'docx')
TYPES_MIME = {'pdf': 'application/pdf', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png',
              'doc': 'application/msword',
              'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}


# RG-M35 : document créé pour la formation, dans un envoi : référence « formation-<n°> » (sinon : type du document type)
PREFIXE_CREE = 'formation-'


def document_cree(session, reference):
    """Le document créé à partir de zéro pour la formation de la session (RG-M35), ou None."""
    numero = str(reference).removeprefix(PREFIXE_CREE)
    if not str(reference).startswith(PREFIXE_CREE) or not numero.isdigit() or len(numero) > 18:
        return None
    return (ModeleFormation.objects.filter(pk=int(numero), formation_id=session.formation_id,
                                           origine=ModeleFormation.Origine.CREE)
            .exclude(type=TypeModele.EMARGEMENT).first())  # SCRUM-267 (RG-M35) : pas les feuilles d'émargement


def document_introuvable():
    """SCRUM-207 : 404 ELEMENT_INTROUVABLE pour un document d'envoi absent (message écrit une seule fois)."""
    return ErreurMetier('ELEMENT_INTROUVABLE', 'Document introuvable', 404)


def interlocuteur_destinataire(categorie, objet, email):
    """SCRUM-174 : entreprise dont l'e-mail part à son interlocuteur : son nom (figé à la programmation) ; '' sinon
    (adresse générale de l'entreprise, apprenant, formateur)."""
    if categorie != Categorie.ENTREPRISE or not email or (objet.interlocuteur_email or '').strip() != email:
        return ''
    return ' '.join(n for n in (objet.interlocuteur_prenom, objet.interlocuteur_nom) if n)



def document_de_fin_dans_envoi(envoi):
    """SCRUM-274 (RG-E33) : un envoi qui contient le certificat de réalisation ou l'attestation de fin de formation
    ne part que si toutes les demi-journées de la session sont clôturées ou non émargées : le message, ou None.
    La programmation, elle, reste possible (décision BA du 06/12/2026)."""
    from quali_formation.emargement_heures import (
        document_de_fin_bloque,  # import ici : il importe ce module
    )
    for element in envoi.elements.all():
        if element.type == EnvoiElement.Type.DOCUMENT:
            bloque = document_de_fin_bloque(element.reference, envoi.session)
            if bloque:
                return bloque
    return None

class EnvoiService:
    @staticmethod
    def _fichier_choisi(utilisateur, reference, envoi):
        """SCRUM-205 : fichier importé par le centre, libre ou déjà rattaché à cet envoi ; 400 sinon."""
        ref = str(reference)
        libre = Q(envoi__isnull=True) | Q(envoi=envoi) if envoi else Q(envoi__isnull=True)
        valide = ref.isdigit() and len(ref) < 19 and utilisateur.organisme_id
        fichier = (FichierImporte.objects.filter(libre, pk=int(ref), organisme_id=utilisateur.organisme_id).first()
                   if valide else None)
        if fichier is None:
            raise ErreurMetier('ELEMENT_INTROUVABLE', 'Un fichier importé est introuvable : importez-le à nouveau.')
        return str(fichier.pk), fichier.nom

    @staticmethod
    def _document_choisi(reference, session):
        """Document créé pour la formation de la session (RG-M35), sinon document type ; None s'il n'existe pas."""
        cree = document_cree(session, reference) if session is not None else None
        if cree is not None:
            return f'{PREFIXE_CREE}{cree.pk}', cree.nom
        # SCRUM-267 (RG-M35) : la feuille d'émargement n'est pas dans les documents de la session (onglet Émargement)
        modele = ModeleOrigine.objects.filter(type=reference).exclude(type=TypeModele.EMARGEMENT).first()
        return (modele.type, modele.nom) if modele is not None else None

    @staticmethod
    def _questionnaire_choisi(utilisateur, reference):
        """Questionnaire ou quiz du centre (SCRUM-277 : les quiz s'envoient aussi, décision BA) ; None s'il n'existe
        pas."""
        try:
            formulaire, origine = formulaire_service._trouver(utilisateur, reference)
        except FormulaireIntrouvable:
            return None
        source = formulaire or origine
        return (str(reference), source.nom) if source.type in (TypeFormulaire.QUESTIONNAIRE, TypeFormulaire.QUIZ) else None

    def _element(self, utilisateur, type_element, reference, envoi=None, session=None):
        """(type, référence, nom) d'un élément : document type, questionnaire ou quiz du centre (SCRUM-277), ou
        fichier importé par le centre (SCRUM-205), libre ou déjà rattaché à cet envoi, ou document créé pour la formation
        de la session (RG-M35). 400 ELEMENT_INTROUVABLE sinon. Découpé en trois (complexité SonarQube)."""
        if type_element == EnvoiElement.Type.FICHIER:
            return type_element, *self._fichier_choisi(utilisateur, reference, envoi)
        if type_element == EnvoiElement.Type.DOCUMENT:
            choisi = self._document_choisi(reference, session)
        else:
            choisi = self._questionnaire_choisi(utilisateur, reference)
        if choisi is None:
            raise ErreurMetier('ELEMENT_INTROUVABLE', 'Un document ou questionnaire choisi n’existe pas dans la '
                               'Bibliothèque.')
        return type_element, *choisi

    @staticmethod
    def _possibles(session):
        """Destinataires possibles de la session : {(catégorie, id): (objet, nom, e-mail)}. Entreprises : celles des
        apprenants inscrits (comme l'onglet Entreprises)."""
        possibles = {}
        for a in session.apprenants.select_related('entreprise_cliente'):
            possibles[(Categorie.APPRENANT, a.pk)] = (a, f'{a.prenom} {a.nom}', (a.email or '').strip())
            e = a.entreprise_cliente
            if e is not None:
                possibles[(Categorie.ENTREPRISE, e.pk)] = (e, e.raison_sociale, email_entreprise(e))
        for f in session.formateurs.all():
            possibles[(Categorie.FORMATEUR, f.pk)] = (f, f'{f.prenom} {f.nom}', (f.email or '').strip())
        return possibles

    def _controler(self, utilisateur, session, elements, destinataires, verbe='programmer', envoi=None):
        """Éléments et destinataires retenus (doublons ignorés) ; 400 ELEMENT_INTROUVABLE, DESTINATAIRE_INTROUVABLE (pas
        inscrit à la session), DESTINATAIRE_SANS_EMAIL. Rien n'est enregistré ici."""
        choisis = []
        for e in elements:
            element = self._element(utilisateur, e['type'], e['reference'], envoi, session)
            if element not in choisis:  # un même élément une seule fois
                choisis.append(element)
        possibles = self._possibles(session)
        retenus = []
        for d in destinataires:
            cle = (d['categorie'], d['id'])
            if cle not in possibles:
                raise ErreurMetier('DESTINATAIRE_INTROUVABLE', 'Un destinataire choisi n’est pas inscrit à cette session.')
            if cle not in [r[0] for r in retenus]:
                retenus.append((cle, *possibles[cle]))
        sans_email = [nom for _, _, nom, email in retenus if not email]
        if sans_email:
            raise ErreurMetier('DESTINATAIRE_SANS_EMAIL', message_sans_email(sans_email, verbe))
        self._controler_convention_contrat(choisis, retenus)
        self._controler_quiz_seuls(choisis, retenus)
        return choisis, retenus

    @staticmethod
    def _controler_quiz_seuls(choisis, retenus):
        """SCRUM-278 (décisions BA) : un envoi de quiz ne contient que des quiz (envoyés depuis l'onglet Quiz) et ne
        vise que des apprenants ; 400 ENVOI_QUIZ_MIXTE, QUIZ_APPRENANTS_SEULEMENT (qui nomme les destinataires refusés)."""
        quiz = [c for c in choisis if c[0] == EnvoiElement.Type.QUESTIONNAIRE and reference_est_quiz(c[1])]
        if not quiz:
            return
        if len(quiz) < len(choisis):
            raise ErreurMetier('ENVOI_QUIZ_MIXTE', 'Un envoi de quiz ne contient que des quiz.')
        refuses = [nom for (categorie, _), _, nom, _ in retenus if categorie != Categorie.APPRENANT]
        if refuses:
            raise ErreurMetier('QUIZ_APPRENANTS_SEULEMENT', 'Un quiz ne s’envoie qu’aux apprenants. Retirez : '
                               f'{", ".join(refuses)}.')

    @staticmethod
    def _controler_convention_contrat(choisis, retenus):
        """La convention se signe avec une entreprise, le contrat de formation avec un particulier : 400
        CONVENTION_PARTICULIER (apprenant sans entreprise), CONTRAT_ENTREPRISE (entreprise), DOCUMENT_FORMATEUR
        (formateur), qui nomment les destinataires concernés. Un contrat pour un apprenant salarié n'est pas bloqué
        (avertissement à confirmer à l'écran seulement)."""
        types = {r for t, r, _ in choisis if t == EnvoiElement.Type.DOCUMENT}
        convention, contrat = TypeModele.CONVENTION in types, TypeModele.CONTRAT in types
        if not (convention or contrat):
            return
        par_categorie = {c: [(objet, nom) for (categorie, _), objet, nom, _ in retenus if categorie == c]
                         for c in Categorie.values}
        formateurs = [nom for _, nom in par_categorie[Categorie.FORMATEUR]]
        if formateurs:
            raise ErreurMetier('DOCUMENT_FORMATEUR', message_documents_formateurs(formateurs, convention and contrat))
        particuliers = [nom for a, nom in par_categorie[Categorie.APPRENANT]
                        if a is not None and a.entreprise_cliente_id is None]
        if convention and particuliers:
            raise ErreurMetier('CONVENTION_PARTICULIER', message_convention_particuliers(particuliers))
        entreprises = [nom for _, nom in par_categorie[Categorie.ENTREPRISE]]
        if contrat and entreprises:
            raise ErreurMetier('CONTRAT_ENTREPRISE', message_contrat_entreprises(entreprises))

    def controler_avant_envoi(self, envoi):
        """SCRUM-176 : avant un envoi déclenché à la main, mêmes contrôles de la convention et du contrat de formation
        qu'à la programmation, sur le contenu enregistré (un envoi programmé avant ces règles peut ne pas les respecter)
        et l'entreprise actuelle de chaque apprenant : 400 DOCUMENT_FORMATEUR, CONVENTION_PARTICULIER,
        CONTRAT_ENTREPRISE, même message. Rien ne part, l'envoi reste tel quel."""
        # SCRUM-202 : un envoi sans fichier ou bloqué ne part pas, même à la main
        if envoi.motif_blocage:
            raise ErreurMetier('ENVOI_BLOQUE', f'Cet envoi est bloqué : {envoi.motif_blocage.lower()}.')
        if not envoi.elements.exists():
            raise ErreurMetier('ENVOI_INCOMPLET', 'Ajoutez d’abord le fichier de cet envoi.')
        choisis = [(e.type, e.reference, e.nom) for e in envoi.elements.all()]
        retenus = [((d.categorie, None), getattr(d, d.categorie.lower()), d.nom, d.email)
                   for d in envoi.destinataires.select_related('apprenant', 'entreprise', 'formateur')]
        self._controler_convention_contrat(choisis, retenus)
        bloque = document_de_fin_dans_envoi(envoi)
        if bloque:  # SCRUM-274 (RG-E33) : « Envoyer maintenant » refusé, rien ne part
            raise ErreurMetier('DEMI_JOURNEES_NON_CLOTUREES', bloque)

    @staticmethod
    def _ecrire_contenu(envoi, choisis, retenus):
        """(Ré)écrit les éléments et les destinataires de l'envoi. SCRUM-205 : rattache les fichiers importés choisis à
        l'envoi et supprime ceux qui en ont été retirés."""
        EnvoiElement.objects.bulk_create(
            EnvoiElement(envoi=envoi, type=t, reference=r, nom=n, ordre=i) for i, (t, r, n) in enumerate(choisis))
        fichiers = [int(r) for t, r, _ in choisis if t == EnvoiElement.Type.FICHIER]
        FichierImporte.objects.filter(pk__in=fichiers).update(envoi=envoi)
        envoi.fichiers.exclude(pk__in=fichiers).delete()
        EnvoiDestinataire.objects.bulk_create(
            EnvoiDestinataire(envoi=envoi, categorie=categorie, nom=nom, email=email,
                              interlocuteur=interlocuteur_destinataire(categorie, objet, email),
                              **{categorie.lower(): objet})
            for (categorie, _), objet, nom, email in retenus)

    def programmer(self, utilisateur, session_id, date_envoi, heure_envoi, mode, elements, destinataires):
        """POST /sessions/<id>/envois/ : enregistre un envoi complet (au moins un élément et un destinataire, date, heure
        et mode : contrôlés par le sérialiseur). 404 SESSION_INTROUVABLE (autre centre), 400 ELEMENT_INTROUVABLE,
        DESTINATAIRE_INTROUVABLE (pas inscrit à la session), DESTINATAIRE_SANS_EMAIL (rien n'est enregistré)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        controler_a_venir(date_envoi, heure_envoi)
        choisis, retenus = self._controler(utilisateur, session, elements, destinataires)
        with transaction.atomic():
            envoi = Envoi.objects.create(session=session, date_envoi=date_envoi, heure_envoi=heure_envoi, mode=mode,
                                         cree_par=utilisateur, date_programmation=maintenant_paris(),
                                         date_choisie=True)  # SCRUM-198 : envoi créé à la main
            self._ecrire_contenu(envoi, choisis, retenus)
        return envoi

    @staticmethod
    def _envoi_de_la_session(session, envoi_id):
        """SCRUM-173 : envoi de cette session (donc du centre) ; 404 ENVOI_INTROUVABLE sinon."""
        envoi = session.envois.filter(pk=envoi_id).first()
        if envoi is None:
            raise ErreurMetier('ENVOI_INTROUVABLE', 'Envoi introuvable', 404)
        return envoi

    @staticmethod
    def _pas_encore_parti(envoi):
        """SCRUM-175 : un envoi déjà parti ne se modifie ni ne se supprime plus : 409 ENVOI_DEJA_PARTI."""
        if envoi.statut == Envoi.Statut.ENVOYE:
            raise ErreurMetier('ENVOI_DEJA_PARTI', MESSAGE_DEJA_PARTI, 409)
        return envoi

    def modifier(self, utilisateur, session_id, envoi_id, date_envoi, heure_envoi, mode, elements, destinataires):
        """SCRUM-173 : PUT /sessions/<id>/envois/<envoi>/ « Enregistrer » : remplace les éléments, destinataires, date,
        heure et mode de l'envoi, avec les mêmes contrôles qu'à la création (rien n'est modifié s'ils échouent). 404
        SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE (pas un envoi de cette session)."""
        session = session_service._session_du_centre(utilisateur, session_id)
        envoi = self._pas_encore_parti(self._envoi_de_la_session(session, envoi_id))
        controler_a_venir(date_envoi, heure_envoi)
        # Demande de la BA : en modification, « enregistrer » au lieu de « programmer »
        choisis, retenus = self._controler(utilisateur, session, elements, destinataires, 'enregistrer', envoi)
        with transaction.atomic():
            if (envoi.date_envoi, envoi.heure_envoi) != (date_envoi, heure_envoi):
                envoi.date_choisie = True  # SCRUM-198 : date modifiée avec le crayon
                envoi.reporte_lendemain = False  # SCRUM-202 : plus un report automatique
            if (envoi.date_envoi, envoi.heure_envoi, envoi.mode) != (date_envoi, heure_envoi, mode):
                # SCRUM-203 : les rappels suivent la nouvelle date ; non lus de l'ancienne retirés (décision BA)
                envoi.notifications.filter(lue=False).delete()
                envoi.date_programmation = maintenant_paris()
            envoi.date_envoi, envoi.heure_envoi, envoi.mode = date_envoi, heure_envoi, mode
            # SCRUM-175 : un envoi « Non envoyé » corrigé est de nouveau programmé
            envoi.statut, envoi.motif_non_envoi, envoi.date_envoi_reelle = Envoi.Statut.PROGRAMME, '', None
            envoi.motif_blocage = ''  # SCRUM-202 : destinataires choisis à la main, l'envoi n'est plus bloqué
            envoi.save(update_fields=['date_envoi', 'heure_envoi', 'mode', 'statut', 'motif_non_envoi',
                                      'date_envoi_reelle', 'date_programmation', 'motif_blocage', 'date_choisie',
                                      'reporte_lendemain'])
            envoi.elements.all().delete()
            envoi.destinataires.all().delete()
            self._ecrire_contenu(envoi, choisis, retenus)
        return Envoi.objects.prefetch_related('elements', 'destinataires').get(pk=envoi.pk)

    def supprimer(self, utilisateur, session_id, envoi_id):
        """SCRUM-173 : DELETE /sessions/<id>/envois/<envoi>/ : supprime l'envoi, ses éléments et ses destinataires. 404
        SESSION_INTROUVABLE (autre centre), ENVOI_INTROUVABLE."""
        session = session_service._session_du_centre(utilisateur, session_id)
        self._pas_encore_parti(self._envoi_de_la_session(session, envoi_id)).delete()

    def lister(self, utilisateur, session_id):
        """GET /sessions/<id>/envois/ : envois de la session, par date et heure. 404 pour une session d'un autre centre."""
        session = session_service._session_du_centre(utilisateur, session_id)
        from quali_formation.plan_type import plan_type_service
        plan_type_service.debloquer(session)  # SCRUM-202 : un destinataire a pu arriver depuis
        return list(session.envois.prefetch_related('elements', 'destinataires'))


    # ---- Visualiser un document d'un envoi (SCRUM-207) ----
    @staticmethod
    def _modele_envoye(utilisateur, session, origine):
        """RG20 (décision BA : la version qui sera envoyée) : (contenu, importé depuis Word ?) du modèle de la formation,
        sinon du modèle générique du compte, sinon du modèle d'origine."""
        sien = ModeleFormation.objects.filter(formation=session.formation, type=origine.type).first()
        if sien is not None:
            return sien.contenu, bool(sien.nom_fichier_importe)
        generique = ModeleGenerique.objects.filter(proprietaire=utilisateur, type=origine.type).first()
        if generique is not None:
            return generique.contenu, generique.statut == ModeleGenerique.Statut.IMPORTE
        return origine.contenu, False

    def _document_envoye(self, utilisateur, session, element):
        """(nom, contenu, importé depuis Word ?) d'un document d'envoi : document créé pour la formation (RG-M35), sinon
        la version du document type qui sera envoyée ; 404 ELEMENT_INTROUVABLE s'il n'existe plus."""
        cree = document_cree(session, element.reference)
        if cree is not None:
            return cree.nom, cree.contenu, bool(cree.nom_fichier_importe)
        origine = ModeleOrigine.objects.filter(type=element.reference).first()
        if origine is None:
            raise document_introuvable()
        contenu, importe = self._modele_envoye(utilisateur, session, origine)
        return origine.nom, contenu, importe

    def _element_de_l_envoi(self, utilisateur, session_id, envoi_id, numero):
        """(session, élément n° `numero` de l'envoi, à partir de 1) ; 404 SESSION_INTROUVABLE (autre centre),
        ENVOI_INTROUVABLE, ELEMENT_INTROUVABLE."""
        session = session_service._session_du_centre(utilisateur, session_id)
        elements = list(self._envoi_de_la_session(session, envoi_id).elements.all())
        if not 1 <= numero <= len(elements):
            raise document_introuvable()
        return session, elements[numero - 1]

    def element(self, utilisateur, session_id, envoi_id, numero):
        """GET /sessions/<id>/envois/<envoi>/elements/<n°>/ : contenu à afficher en lecture seule. Document type : la
        version qui sera envoyée, sans personnalisation (variables {{code}} et leurs libellés), `importe` si elle vient
        d'un fichier Word (l'écran la télécharge alors en Word, décision BA). Questionnaire : sa page en lecture seule.
        404 ELEMENT_INTROUVABLE si l'élément n'existe plus dans la Bibliothèque."""
        session, element = self._element_de_l_envoi(utilisateur, session_id, envoi_id, numero)
        if element.type == EnvoiElement.Type.FICHIER:  # SCRUM-205 : affiché tel quel, ou téléchargé (Word)
            fichier = self._fichier_de_l_element(element)
            return {'type': element.type, 'nom': fichier.nom, 'format': fichier.format, 'contenu': None,
                    'importe': fichier.format in FORMATS_WORD, 'variables': []}
        dictionnaire = dictionnaire_variables()
        if element.type == EnvoiElement.Type.DOCUMENT:
            nom, contenu, importe = self._document_envoye(utilisateur, session, element)
            return {'type': element.type, 'nom': nom, 'contenu': contenu, 'importe': importe,
                    'variables': [{'code': c, 'libelle': dictionnaire.get(c, c)} for c in variables_du_contenu(contenu)]}
        try:
            page = formulaire_service.obtenir(utilisateur, element.reference)
        except FormulaireIntrouvable:
            raise document_introuvable() from None
        # SCRUM-204 : « Copier le lien » : lien personnel de chaque destinataire pour ce questionnaire
        return {'type': element.type, 'nom': page['nom'], 'contenu': page['contenu'], 'importe': False,
                'variables': page['variables'], 'liens': reponse_service.liens_de_l_element(element)}

    def element_word(self, utilisateur, session_id, envoi_id, numero):
        """GET /sessions/<id>/envois/<envoi>/elements/<n°>/export.docx : le document type en Word (version qui sera
        envoyée, variables écrites {{code}}) ; 404 ELEMENT_INTROUVABLE pour un questionnaire."""
        session, element = self._element_de_l_envoi(utilisateur, session_id, envoi_id, numero)
        if element.type != EnvoiElement.Type.DOCUMENT:
            raise document_introuvable()
        nom, contenu, _ = self._document_envoye(utilisateur, session, element)
        champs_log = {'class': 'EnvoiService', 'method': 'element_word', 'type_modele': element.reference,
                      CHAMP_ORGANISME: str(utilisateur.organisme_id)}
        return fichier_word(contenu, nom, champs_log)

    # ---- Importer un document pour un envoi (SCRUM-205) ----
    def importer_fichier(self, utilisateur, session_id, fichier):
        """POST /sessions/<id>/envois/fichiers/ (multipart, champ « fichier ») : enregistre le fichier, pas encore
        rattaché à un envoi (il le sera au clic sur « Programmer »). PDF, Word, JPG ou PNG, 10 Mo au plus : 400
        FORMAT_INVALIDE / FICHIER_TROP_VOLUMINEUX / FICHIER_REQUIS sinon. 404 SESSION_INTROUVABLE (autre centre)."""
        session_service._session_du_centre(utilisateur, session_id)
        if fichier is None:
            raise ErreurMetier('FICHIER_REQUIS', 'Choisissez un fichier.')
        nom = fichier.name[:255]
        extension = Path(nom).suffix.lower().lstrip('.')
        if extension not in FORMATS_DOCUMENT:
            raise ErreurMetier('FORMAT_INVALIDE', MESSAGE_FORMAT_REFUSE)
        if fichier.size > TAILLE_MAX_DOCUMENT:
            raise ErreurMetier('FICHIER_TROP_VOLUMINEUX', MESSAGE_FICHIER_TROP_GROS)
        return FichierImporte.objects.create(organisme_id=utilisateur.organisme_id, nom=nom, format=extension,
                                             taille=fichier.size, contenu=fichier.read(), importe_par=utilisateur)

    @staticmethod
    def fichiers_importes(utilisateur, session_id):
        """SCRUM-284 : GET /sessions/<id>/envois/fichiers/ : documents importés par le centre pour ses envois
        (« Documents importés » de « Choisir dans mes modèles »), un seul par nom et taille (le premier importé), le plus
        récent d'abord. Les fichiers choisis puis abandonnés (sans envoi) ne sont pas proposés."""
        session_service._session_du_centre(utilisateur, session_id)  # compte d'un centre (404 sinon)
        vus, fichiers = set(), []
        for f in (FichierImporte.objects.filter(organisme_id=utilisateur.organisme_id, envoi__isnull=False)
                  .only('id', 'nom', 'format', 'taille', 'date_import').order_by('date_import', 'id')):
            if (f.nom, f.taille) not in vus:
                vus.add((f.nom, f.taille))
                fichiers.append(f)
        return sorted(fichiers, key=lambda f: (f.date_import, f.pk), reverse=True)

    @staticmethod
    def copier_fichier(utilisateur, session_id, fichier_id):
        """SCRUM-284 : POST /sessions/<id>/envois/fichiers/<fichier>/copie : copie libre d'un document importé du
        centre, à ajouter à un nouvel envoi (l'original reste avec le sien). 404 ELEMENT_INTROUVABLE (autre centre)."""
        session_service._session_du_centre(utilisateur, session_id)
        source = FichierImporte.objects.filter(pk=fichier_id, organisme_id=utilisateur.organisme_id).first()
        if source is None:
            raise document_introuvable()
        return FichierImporte.objects.create(organisme_id=source.organisme_id, nom=source.nom, format=source.format,
                                             taille=source.taille, contenu=source.contenu, importe_par=utilisateur)

    @staticmethod
    def _fichier_de_l_element(element):
        """Fichier importé d'un élément FICHIER, rattaché à son envoi ; 404 ELEMENT_INTROUVABLE sinon."""
        fichier = FichierImporte.objects.filter(pk=int(element.reference), envoi_id=element.envoi_id).first()
        if fichier is None:
            raise document_introuvable()
        return fichier

    def element_fichier(self, utilisateur, session_id, envoi_id, numero):
        """GET /sessions/<id>/envois/<envoi>/elements/<n°>/fichier : (contenu, type MIME, nom) du fichier importé, tel
        quel ; 404 ELEMENT_INTROUVABLE pour un document type ou un questionnaire."""
        _, element = self._element_de_l_envoi(utilisateur, session_id, envoi_id, numero)
        if element.type != EnvoiElement.Type.FICHIER:
            raise document_introuvable()
        return self.contenu_fichier(element)

    def contenu_fichier(self, element):
        """(contenu, type MIME, nom) du fichier importé d'un élément FICHIER, tel quel (SCRUM-205, SCRUM-174)."""
        fichier = self._fichier_de_l_element(element)
        return bytes(fichier.contenu), TYPES_MIME.get(fichier.format, 'application/octet-stream'), fichier.nom


envoi_service = EnvoiService()
