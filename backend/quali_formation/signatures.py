"""SCRUM-262 « Envoyer un document pour signature depuis la Bibliothèque » (RG-S01 à RG-S07, RG-S10, RG-S16 à RG-S19,
RG-S31).

Depuis un document à signer ouvert dans la Bibliothèque : choix de la session, des personnes concernées (RG-S04), de
l'ordre des signataires (RG-S16) et des réglages de cet envoi (RG-S18), puis un exemplaire par personne cochée, rempli
avec ses informations (RG-S06) et envoyé à Yousign. Document signé par l'organisme seul : une seule demande Yousign
avec tous les exemplaires, l'organisme signe une fois (RG-S17). L'organisme signe avec le compte connecté (décision BA
du 04/12/2026, RG-S39). Une seule demande active par personne, document et session, d'où que parte l'envoi (RG-S05).
Journaux : jamais de nom, d'e-mail, de téléphone ni de lien de signature (RG-S37)."""

import re
from dataclasses import dataclass, field

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.utils import timezone

from quali_formation.documents_session import (
    CSS_PDF,
    Contexte,
    DocumentSessionService,
    _personne,
    pdf_depuis_html,
    remplir,
)
from quali_formation.envois import PREFIXE_CREE
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import (
    Apprenant,
    DemandeSignature,
    Entreprise,
    Formateur,
    ModeleFormation,
    ModeleGenerique,
    ModeleOrigine,
    TypeModele,
)
from quali_formation.services import ErreurMetier, formations_visibles, session_service
from quali_formation.signature import SignatureRefusee, controler_reglages, signable
from quali_formation.yousign import YousignIndisponible, client_yousign

Statut = DemandeSignature.Statut
CHAMP_ORGANISME = 'utilisateur.organisme_id'

# RG-S03 : version qui part
VERSION_ORIGINE = "Modèle d'origine"
VERSION_FORMATION = 'Modèle de la formation'
VERSION_CREE = 'Document créé pour la formation'
VERSIONS_GENERIQUE = {ModeleGenerique.Statut.PERSONNALISE: 'Personnalisé', ModeleGenerique.Statut.IMPORTE: 'Mon document'}

# RG-S04 : personnes concernées par chaque document
APPRENANTS, PARTICULIERS, ENTREPRISES, FORMATEURS = 'apprenants', 'particuliers', 'entreprises', 'formateurs'
CONCERNES = {TypeModele.CONVENTION: ENTREPRISES, TypeModele.CONTRAT: PARTICULIERS,
             TypeModele.CONTRAT_SOUS_TRAITANCE: FORMATEURS, TypeModele.ATTESTATION: APPRENANTS,
             TypeModele.CERTIFICAT: APPRENANTS}
# RG-S31 : documents de fin de formation
APRES_LA_FIN = (TypeModele.ATTESTATION, TypeModele.CERTIFICAT)
MESSAGES_PERSONNE = {
    PARTICULIERS: 'Aucun particulier dans cette session : le contrat ne concerne que les apprenants qui paient '
                  'eux-mêmes.',
    FORMATEURS: 'Cette session n’a pas de formateur externe : pas de contrat de sous-traitance à envoyer.',
    ENTREPRISES: 'Aucune entreprise cliente dans cette session : pas de convention à envoyer.',
}
MESSAGE_PERSONNE = 'Personne à qui envoyer ce document dans cette session.'
LIBELLES_CHAMPS = {'email': 'e-mail', 'telephone': 'téléphone', 'prenom': 'prénom du signataire',
                   'nom': 'nom du signataire'}
TELEPHONE = re.compile(r'^0\d{9}$')
# Emplacement de signature repéré par Yousign dans le PDF (ancre en blanc, invisible à l'impression)
ANCRE = '<p style="color:#FFFFFF;font-size:6pt">{{{{s{}|signature|180|60}}}}</p>'
ZONES = re.compile(r'<div class="sigz"[^>]*?data-signataires="([^"]*)"')
LIGNE_SIGNATURE = re.compile(r'<p class="sgl">.*?</p>', re.DOTALL)
CSS_SIGNATURE = '''
p.sigz-h { font-size: 8pt; color: #6B7280; margin-top: 12pt; }
div.sgb { border: 1px solid #D1D5DB; padding: 4pt 6pt; margin: 4pt 0; }
p.sgt { font-weight: bold; }
p.sgl { color: #9CA3AF; }
'''


def _refus(code, message, statut_http=400, **details):
    return ErreurMetier(code, message, statut_http, **details)


PERSONNE_INTROUVABLE = 'PERSONNE_INTROUVABLE'


def _personne_introuvable():
    return _refus(PERSONNE_INTROUVABLE, 'Personne introuvable', 404)


def session_terminee(session):
    """RG-S31 : certificat et attestation partent à partir du dernier jour de la session (décision BA du 04/12/2026)."""
    return session.date_fin <= timezone.localdate()


# ---- Le document et sa version ----

@dataclass
class Document:
    reference: str
    nom: str
    type: str | None = None  # type du document type ; None pour un document créé pour la formation
    cree: object = None
    formation_id: int | None = None  # document d'une formation : seulement ses sessions (RG-S07)


@dataclass
class Version:
    libelle: str
    contenu: str
    signature: dict | None


def trouver_document(utilisateur, reference, formation_id=None):
    """Document à signer (RG-S01, RG-M32) ; 404 DOCUMENT_INTROUVABLE, 400 DOCUMENT_NON_SIGNABLE."""
    reference = str(reference or '')
    if reference.startswith(PREFIXE_CREE):
        numero = reference.removeprefix(PREFIXE_CREE)
        cree = (ModeleFormation.objects.filter(pk=int(numero), origine=ModeleFormation.Origine.CREE,
                                               formation__in=formations_visibles(utilisateur)).first()
                if numero.isdigit() and len(numero) < 19 else None)
        if cree is None:
            raise _refus('DOCUMENT_INTROUVABLE', 'Document introuvable', 404)
        if not cree.signature:
            raise _refus('DOCUMENT_NON_SIGNABLE', 'Ce document ne se signe pas.')
        return Document(f'{PREFIXE_CREE}{cree.pk}', cree.nom, cree=cree, formation_id=cree.formation_id)
    origine = ModeleOrigine.objects.filter(type=reference.upper()).first()
    if origine is None:
        raise _refus('DOCUMENT_INTROUVABLE', 'Document introuvable', 404)
    if not signable(origine.type):
        raise _refus('DOCUMENT_NON_SIGNABLE', 'Ce document ne se signe pas.')
    if formation_id is not None and not formations_visibles(utilisateur).filter(pk=formation_id).exists():
        raise _refus('FORMATION_INTROUVABLE', 'Formation introuvable', 404)
    return Document(origine.type, origine.nom, type=origine.type, formation_id=formation_id)


def version_envoyee(utilisateur, document, session):
    """RG-S03 : la version de la formation de la session : document créé, modèle de la formation, sinon modèle
    générique du compte (Personnalisé, Mon document), sinon modèle d'origine."""
    if document.cree is not None:
        return Version(VERSION_CREE, document.cree.contenu, document.cree.signature)
    sien = ModeleFormation.objects.filter(formation_id=session.formation_id, type=document.type).first()
    if sien is not None:
        return Version(VERSION_FORMATION, sien.contenu, sien.signature)
    generique = ModeleGenerique.objects.filter(proprietaire=utilisateur, type=document.type).first()
    if generique is not None:
        return Version(VERSIONS_GENERIQUE.get(generique.statut, VERSION_ORIGINE), generique.contenu,
                       generique.signature)
    return Version(VERSION_ORIGINE, ModeleOrigine.objects.get(type=document.type).contenu, None)


def a_une_zone(version):
    return bool(version.signature) and 'class="sigz"' in (version.contenu or '')


# ---- Personnes concernées et signataires ----

@dataclass
class Exemplaire:
    """Un exemplaire : la personne concernée (RG-S04) et ce qu'il faut pour le remplir."""
    cle: str
    nom: str
    detail: str
    apprenant: object = None
    entreprise: object = None
    formateur: object = None
    apprenants: list = field(default_factory=list)


def _famille(document, signataires):
    """RG-S04 : qui reçoit le document ; document créé pour une formation : selon les signataires de sa carte."""
    if document.type is not None:
        return CONCERNES[document.type]
    for role, famille in (('apprenant', APPRENANTS), ('entreprise', ENTREPRISES), ('formateur', FORMATEURS)):
        if role in signataires:
            return famille
    return APPRENANTS


def _detail_apprenant(apprenant):
    return apprenant.entreprise_cliente.raison_sociale if apprenant.entreprise_cliente_id else 'Particulier'


def exemplaires(session, famille):
    apprenants = list(session.apprenants.select_related('entreprise_cliente').order_by('nom', 'prenom', 'id'))
    if famille == ENTREPRISES:
        entreprises = {a.entreprise_cliente_id: a.entreprise_cliente for a in apprenants if a.entreprise_cliente_id}
        resultat = []
        for e in sorted(entreprises.values(), key=lambda e: e.raison_sociale):
            siens = [a for a in apprenants if a.entreprise_cliente_id == e.pk]
            pluriel = 's' if len(siens) > 1 else ''
            resultat.append(Exemplaire(f'entreprise-{e.pk}', e.raison_sociale,
                                       f'{len(siens)} apprenant{pluriel} · envoyée à son signataire', entreprise=e,
                                       apprenants=siens))
        return resultat
    if famille == FORMATEURS:
        return [Exemplaire(f'formateur-{f.pk}', _personne(f.prenom, f.nom), 'Formateur externe', formateur=f,
                           apprenants=apprenants)
                for f in DocumentSessionService.sous_traitants(session)]
    if famille == PARTICULIERS:
        apprenants_vises = [a for a in apprenants if not a.entreprise_cliente_id]
    else:
        apprenants_vises = apprenants
    return [Exemplaire(f'apprenant-{a.pk}', _personne(a.prenom, a.nom), _detail_apprenant(a), apprenant=a,
                       entreprise=a.entreprise_cliente, apprenants=apprenants)
            for a in apprenants_vises]


def _fiche_entreprise(entreprise):
    return {'cle': f'entreprise-{entreprise.pk}', 'prenom': entreprise.interlocuteur_prenom,
            'nom': entreprise.interlocuteur_nom, 'email': entreprise.interlocuteur_email,
            'telephone': entreprise.interlocuteur_telephone}


def _fiche_personne(cle, personne):
    return {'cle': cle, 'prenom': personne.prenom, 'nom': personne.nom, 'email': personne.email,
            'telephone': getattr(personne, 'telephone', '')}


def _formateur_de(exemplaire, session):
    if exemplaire.formateur is not None:
        return exemplaire.formateur
    formateurs = list(session.formateurs.all())
    return formateurs[0] if len(formateurs) == 1 else None


def signataire(role, exemplaire, session, utilisateur):
    """La personne qui signe pour ce rôle dans cet exemplaire : {cle, prenom, nom, email, telephone}, ou None si
    personne ne correspond (ex. l'entreprise d'un particulier)."""
    if role == 'organisme':  # le compte connecté (RG-S39)
        return {'cle': None, 'prenom': utilisateur.prenom or 'Organisme',
                'nom': utilisateur.nom or utilisateur.organisme.raison_sociale, 'email': utilisateur.email,
                'telephone': ''}
    if role == 'entreprise':
        return _fiche_entreprise(exemplaire.entreprise) if exemplaire.entreprise is not None else None
    if role == 'apprenant':
        a = exemplaire.apprenant
        return _fiche_personne(f'apprenant-{a.pk}', a) if a is not None else None
    formateur = _formateur_de(exemplaire, session)
    return _fiche_personne(f'formateur-{formateur.pk}', formateur) if formateur is not None else None


ROLES = {'entreprise': 'l’entreprise cliente', 'apprenant': 'l’apprenant', 'formateur': 'le formateur'}


def manques(signataires, exemplaire, session, utilisateur):
    """RG-S10, RG-S19 : informations manquantes de l'exemplaire : [{cle, champ, libelle}] ; le téléphone n'est
    demandé que pour un code par SMS (l'écran le filtre selon la vérification choisie). `cle` None : rien à compléter
    dans la fenêtre (ex. pas d'entreprise cliente)."""
    resultat = []
    for role in signataires:
        fiche = signataire(role, exemplaire, session, utilisateur)
        if fiche is None:
            resultat.append({'cle': None, 'champ': role, 'libelle': f'signataire ({ROLES[role]})'})
            continue
        if fiche['cle'] is None:
            continue
        for champ in ('prenom', 'nom', 'email', 'telephone'):
            if not (fiche[champ] or '').strip():
                resultat.append({'cle': fiche['cle'], 'champ': champ, 'libelle': LIBELLES_CHAMPS[champ]})
    return resultat


def deja_envoyes(session, reference):
    """RG-S05 : personnes qui ont déjà une demande active pour ce document dans cette session."""
    return set(DemandeSignature.objects.filter(session=session, reference=reference, statut__in=DemandeSignature.ACTIFS)
               .values_list('personne', flat=True))


# ---- Le PDF de chaque exemplaire ----

def ancrer(contenu, ordre):
    """Ancres Yousign sous la ligne « Signature » de chaque zone, numérotées selon l'ordre de signature de cet envoi
    (s1 = premier signataire). Zones absentes (brouillon jamais réécrit par l'éditeur) : ancres à la fin du document."""
    trouve = ZONES.search(contenu)
    roles = trouve.group(1).split(',') if trouve else []
    debut = trouve.start() if trouve else len(contenu)
    lignes = list(LIGNE_SIGNATURE.finditer(contenu, debut))
    morceaux, position, places = [], 0, set()
    for role, ligne in zip(roles, lignes, strict=False):
        if role in ordre:
            morceaux += [contenu[position:ligne.end()], ANCRE.format(ordre.index(role) + 1)]
            position = ligne.end()
            places.add(role)
    morceaux.append(contenu[position:])
    morceaux += [ANCRE.format(i + 1) for i, role in enumerate(ordre) if role not in places]
    return ''.join(morceaux)


def pdf_exemplaire(version, exemplaire, session, utilisateur, ordre, nom):
    contexte = Contexte(session=session, organisme=utilisateur.organisme, apprenant=exemplaire.apprenant,
                        entreprise=exemplaire.entreprise, apprenants=exemplaire.apprenants,
                        formateur=exemplaire.formateur, date_generation=timezone.localdate())
    return pdf_depuis_html(ancrer(remplir(version.contenu, contexte), ordre), nom, css=CSS_PDF + CSS_SIGNATURE)


# ---- Service ----

class SignatureService:
    @staticmethod
    def _sessions(utilisateur, document):
        sessions = session_service.lister_sessions(utilisateur)
        if document.formation_id is not None:
            sessions = sessions.filter(formation_id=document.formation_id)
        return list(sessions.order_by('date_debut', 'id'))

    @staticmethod
    def _blocage(document, version, session, liste, famille):
        """Ce qui empêche tout envoi pour cette session : {code, message} ou None."""
        if not a_une_zone(version):
            return {'code': 'SANS_ZONE', 'message': 'Ce document n’a pas encore de zone de signature. Ajoutez-la '
                                                    'd’abord sur le document, dans la Bibliothèque.'}
        if document.type in APRES_LA_FIN and not session_terminee(session):
            nom = 'Le certificat de réalisation' if document.type == TypeModele.CERTIFICAT \
                else 'L’attestation de fin de formation'
            return {'code': 'SESSION_PAS_TERMINEE',
                    'message': f'{nom} s’envoie seulement après la fin de la session. Choisissez une session terminée.'}
        from quali_formation.emargement_heures import (
            document_de_fin_bloque,  # import ici : il importe documents_session
        )
        bloque = document.type and document_de_fin_bloque(document.type, session)
        if bloque:  # SCRUM-274 (RG-E33)
            return {'code': 'DEMI_JOURNEES_NON_CLOTUREES', 'message': bloque}
        if not liste:
            return {'code': 'PERSONNE', 'message': MESSAGES_PERSONNE.get(famille, MESSAGE_PERSONNE)}
        return None

    def _etat(self, utilisateur, document, session):
        version = version_envoyee(utilisateur, document, session)
        signataires = (version.signature or {}).get('signataires') or ['organisme']
        famille = _famille(document, signataires)
        liste = exemplaires(session, famille)
        return version, signataires, famille, liste

    @log_metier("service", champs=[CHAMP_ORGANISME, "reference", "session_id", "resultat.nombre_personnes"],
                message="Envoi pour signature préparé")
    def preparer(self, utilisateur, reference, formation_id=None, session_id=None):
        """La fenêtre « Envoyer pour signature » pour une session (la première si aucune n'est choisie)."""
        document = trouver_document(utilisateur, reference, formation_id)
        sessions = self._sessions(utilisateur, document)
        reponse = {'document': {'reference': document.reference, 'nom': document.nom},
                   'sessions': [{'id': s.pk, 'formation': s.formation.intitule, 'date_debut': s.date_debut,
                                 'date_fin': s.date_fin} for s in sessions],
                   'session': None, 'nombre_personnes': 0}
        if not sessions:
            reponse['blocage'] = {'code': 'SANS_SESSION', 'message': 'Aucune session n’est prévue pour cette '
                                  'formation. Un document s’envoie toujours pour une session : créez d’abord la session.'}
            return reponse
        session = next((s for s in sessions if str(s.pk) == str(session_id)), sessions[0])
        version, signataires, famille, liste = self._etat(utilisateur, document, session)
        deja = deja_envoyes(session, document.reference)
        reponse.update({
            'session': session.pk, 'version': version.libelle, 'famille': famille,
            'signataires': signataires, 'ordre': (version.signature or {}).get('ordre', 'libre'),
            'reglages': {c: (version.signature or {}).get(c) for c in ('verification', 'expiration_jours', 'relance_jours')},
            'organisme_seul': signataires == ['organisme'],
            'blocage': self._blocage(document, version, session, liste, famille),
            'personnes': [{'cle': e.cle, 'nom': e.nom, 'detail': e.detail, 'deja_envoye': e.cle in deja,
                           'manques': manques(signataires, e, session, utilisateur)} for e in liste],
            'nombre_personnes': len(liste),
        })
        return reponse

    @staticmethod
    def _reglages(donnees, signataires, ordre):
        """RG-S16, RG-S18 : ordre et réglages de cet envoi (les mêmes signataires que le modèle, dans l'ordre choisi)."""
        choisis = donnees.get('signataires') or signataires
        if not isinstance(choisis, list) or sorted(map(str, choisis)) != sorted(signataires):
            raise _refus('SIGNATURE_INVALIDE', 'Les signataires de cet envoi sont ceux du modèle.')
        reglages = donnees.get('reglages') if isinstance(donnees.get('reglages'), dict) else {}
        try:
            return controler_reglages({'signataires': choisis, 'ordre': ordre,
                                       **{c: reglages.get(c) for c in ('verification', 'expiration_jours',
                                                                       'relance_jours')}})
        except SignatureRefusee as e:
            raise _refus(e.code, e.message) from None

    @staticmethod
    def _choisis(donnees, liste, deja, signataires, session, utilisateur, verification):
        cles = donnees.get('personnes')
        if not isinstance(cles, list) or not cles:
            raise _refus('PERSONNE_OBLIGATOIRE', 'Cochez au moins une personne.')
        par_cle = {e.cle: e for e in liste}
        choisis = []
        for cle in dict.fromkeys(map(str, cles)):
            exemplaire = par_cle.get(cle)
            if exemplaire is None:
                raise _refus(PERSONNE_INTROUVABLE, 'Une personne cochée n’est pas concernée par ce document.')
            if cle in deja:
                raise _refus('DEJA_ENVOYE', f'Ce document a déjà été envoyé à {exemplaire.nom} pour cette session.', 409)
            manque = [m for m in manques(signataires, exemplaire, session, utilisateur)
                      if m['champ'] != 'telephone' or verification == 'sms']
            if manque:
                raise _refus('INFORMATION_MANQUANTE', f'Information manquante pour {exemplaire.nom} : '
                             f'{manque[0]["libelle"]}.')
            choisis.append(exemplaire)
        return choisis

    @log_metier("service", champs=[CHAMP_ORGANISME, "resultat.session_id", "resultat.reference",
                                   "resultat.envoyes", "resultat.echecs"],
                message="Document envoyé pour signature", message_echec="Échec de l'envoi pour signature")
    def envoyer(self, utilisateur, donnees):
        """« Envoyer pour signature » : un exemplaire par personne cochée (RG-S06), refusé (400, 409) avant tout appel
        à Yousign si une règle n'est pas respectée. → {session_id, reference, envoyes, echecs}."""
        document = trouver_document(utilisateur, donnees.get('reference'), donnees.get('formation'))
        session = next((s for s in self._sessions(utilisateur, document) if str(s.pk) == str(donnees.get('session'))),
                       None)
        if session is None:
            raise _refus('SESSION_INTROUVABLE', 'Session introuvable', 404)
        version, signataires, famille, liste = self._etat(utilisateur, document, session)
        blocage = self._blocage(document, version, session, liste, famille)
        if blocage:
            raise _refus(blocage['code'], blocage['message'])
        reglages = self._reglages(donnees, signataires, version.signature['ordre'])
        choisis = self._choisis(donnees, liste, deja_envoyes(session, document.reference), signataires, session,
                                utilisateur, reglages['verification'])
        contexte = {'utilisateur': utilisateur, 'document': document, 'session': session, 'version': version,
                    'reglages': reglages}
        if reglages['signataires'] == ['organisme']:
            envoyes, echecs = self._envoyer_groupe(contexte, choisis)
        else:
            envoyes, echecs = self._envoyer_un_par_un(contexte, choisis)
        if not envoyes:
            raise self._echec_yousign(contexte.get('motif'))
        return {'session_id': session.pk, 'reference': document.reference, 'envoyes': envoyes, 'echecs': len(echecs),
                'noms_echecs': echecs}

    @staticmethod
    def _echec_yousign(motif):
        """Rien n'est parti : Yousign a refusé la demande (4xx : adresse non acceptée, ex. sandbox limitée aux membres
        de l'organisation Yousign) ou ne répond pas. Le motif est journalisé, sans donnée personnelle."""
        if str(motif or '').startswith('API_HTTP_4'):
            return _refus('YOUSIGN_REFUS', 'Yousign a refusé la demande. Vérifiez les adresses e-mail des signataires '
                          '(dans la sandbox, seules les adresses de votre organisation Yousign sont acceptées).', 502,
                          motif=motif)
        return _refus('YOUSIGN_INDISPONIBLE', 'Yousign n’a pas pu recevoir le document. Réessayez dans quelques '
                      'minutes.', 502, motif=motif)

    @staticmethod
    def _nom_fichier(document, exemplaire):
        return f'{document.nom} - {exemplaire.nom}.pdf'

    def _envoyer_un_par_un(self, c, choisis):
        envoyes, echecs = 0, []
        ordre = c['reglages']['signataires']
        for exemplaire in choisis:
            pdf = pdf_exemplaire(c['version'], exemplaire, c['session'], c['utilisateur'], ordre, c['document'].nom)
            personnes = [signataire(role, exemplaire, c['session'], c['utilisateur']) for role in ordre]
            try:
                identifiant = client_yousign.creer_demande(f"{c['document'].nom} - {exemplaire.nom}",
                                                           [(self._nom_fichier(c['document'], exemplaire), pdf)],
                                                           personnes, c['reglages'])
            except YousignIndisponible as e:
                c['motif'] = e.motif
                echecs.append(exemplaire.nom)
                continue
            envoyes += self._enregistrer(c, exemplaire, identifiant, Statut.EN_ATTENTE, pdf)
        return envoyes, echecs

    def _envoyer_groupe(self, c, choisis):
        """RG-S17 : l'organisme signe une seule fois : une demande Yousign avec l'exemplaire de chaque personne."""
        ordre = ['organisme']
        pdfs = [pdf_exemplaire(c['version'], e, c['session'], c['utilisateur'], ordre, c['document'].nom)
                for e in choisis]
        organisme = signataire('organisme', None, c['session'], c['utilisateur'])
        try:
            identifiant = client_yousign.creer_demande(
                f"{c['document'].nom} - {c['session'].formation.intitule}",
                [(self._nom_fichier(c['document'], e), pdf) for e, pdf in zip(choisis, pdfs, strict=True)],
                [organisme], c['reglages'])
        except YousignIndisponible as e:
            c['motif'] = e.motif
            return 0, [exemplaire.nom for exemplaire in choisis]
        envoyes = sum(self._enregistrer(c, e, identifiant, Statut.A_SIGNER_PAR_VOUS, pdf)
                      for e, pdf in zip(choisis, pdfs, strict=True))
        return envoyes, []

    @staticmethod
    def _enregistrer(c, exemplaire, identifiant, statut, pdf):
        try:
            with transaction.atomic():
                DemandeSignature.objects.create(
                    session=c['session'], reference=c['document'].reference, nom_document=c['document'].nom,
                    version=c['version'].libelle, personne=exemplaire.cle, destinataire=exemplaire.nom,
                    apprenant=exemplaire.apprenant, entreprise=exemplaire.entreprise if exemplaire.cle.startswith(
                        'entreprise-') else None,
                    formateur=exemplaire.formateur, statut=statut, reglages=c['reglages'], yousign_id=identifiant,
                    fichier=pdf, envoye_par=c['utilisateur'])
        except IntegrityError:  # envoyé au même moment depuis un autre écran (RG-S05)
            return 0
        return 1

    # ---- « Compléter » (RG-S10) ----

    @staticmethod
    def _fiche(utilisateur, cle):
        """(objet, {champ API: champ du modèle}) de la fiche d'une personne du centre ; 404 sinon."""
        famille, _, numero = str(cle).partition('-')
        modeles = {'apprenant': (Apprenant, {'email': 'email', 'telephone': 'telephone'}),
                   'formateur': (Formateur, {'email': 'email', 'telephone': 'telephone'}),
                   'entreprise': (Entreprise, {'prenom': 'interlocuteur_prenom', 'nom': 'interlocuteur_nom',
                                               'email': 'interlocuteur_email',
                                               'telephone': 'interlocuteur_telephone'})}
        if famille not in modeles or not numero.isdigit() or len(numero) > 18 or utilisateur.organisme_id is None:
            raise _personne_introuvable()
        modele, champs = modeles[famille]
        objet = modele.objects.filter(pk=int(numero), organisme_id=utilisateur.organisme_id).first()
        if objet is None:
            raise _personne_introuvable()
        return objet, champs

    @staticmethod
    def _valeur(champ, valeur):
        valeur = str(valeur or '').strip()
        if not valeur:
            raise _refus('INFORMATION_OBLIGATOIRE', f'Renseignez le {LIBELLES_CHAMPS[champ]}.')
        if champ == 'email':
            try:
                validate_email(valeur)
            except ValidationError:
                raise _refus('EMAIL_INVALIDE', 'Saisissez une adresse e-mail valide.') from None
            return valeur.lower()
        if champ == 'telephone' and not TELEPHONE.match(valeur.replace(' ', '')):
            raise _refus('TELEPHONE_INVALIDE', 'Saisissez un numéro à 10 chiffres, commençant par 0.')
        return valeur.replace(' ', '') if champ == 'telephone' else valeur[:100]

    @log_metier("service", champs=[CHAMP_ORGANISME, "resultat.famille", "resultat.champs"],
                message="Information complétée pour un envoi en signature")
    def completer(self, utilisateur, cle, donnees):
        """« Compléter » : l'information saisie dans la fenêtre est enregistrée dans la fiche de la personne."""
        objet, champs = self._fiche(utilisateur, cle)
        saisis = {c: v for c, v in (donnees if isinstance(donnees, dict) else {}).items() if c in champs}
        if not saisis:
            raise _refus('INFORMATION_OBLIGATOIRE', 'Renseignez l’information manquante.')
        for champ, valeur in saisis.items():
            setattr(objet, champs[champ], self._valeur(champ, valeur))
        objet.save(update_fields=[champs[c] for c in saisis])
        return {'cle': str(cle), 'famille': str(cle).partition('-')[0], 'champs': ','.join(sorted(saisis))}

    # ---- Onglet Documents de la Session (minimum, RG-S08) ----

    def lister(self, utilisateur, session_id):
        """Les exemplaires envoyés en signature pour une session, avec leur statut ; 404 pour un autre centre."""
        session = session_service._session_du_centre(utilisateur, session_id)
        return [{'id': d.pk, 'document': d.nom_document, 'version': d.version, 'destinataire': d.destinataire,
                 'statut': d.statut, 'statut_libelle': d.get_statut_display(), 'date_envoi': d.date_envoi}
                for d in session.demandes_signature.order_by('-date_envoi', 'id')]


signature_service = SignatureService()
