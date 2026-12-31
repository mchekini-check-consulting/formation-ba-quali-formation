"""SCRUM-290 « Envoyer une facture par e-mail » (couche service) : fenêtre d'envoi pré-remplie (À, objet, message,
pièces jointes), puis envoi : numéro définitif FAC-AAAA-NNNN (sans trou : il n'est gardé que si l'e-mail est parti),
statut « Envoyée », échéance, PDF figé (SCRUM-289), e-mail depuis l'adresse du centre, trace dans « Suivi des envois ».
Les blocages (paramètres de facturation, émargement) sont ceux de facturation.conditions_envoi."""

import logging

from django.conf import settings
from django.core import mail
from django.core.exceptions import ValidationError
from django.core.mail import EmailMessage
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import (
    date_fr,
    document_session_service,
    montant_fr,
)
from quali_formation.emargement import CLOTUREE, statut
from quali_formation.emargement_pdf import fichier as fichier_feuille
from quali_formation.envois import maintenant_paris
from quali_formation.facturation import conditions_envoi
from quali_formation.facture_pdf import date_facture, echeance, figer_pdf, nom_fichier
from quali_formation.models import (
    DocumentEnvoye,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    Facture,
    Organisme,
)
from quali_formation.services import (
    DonneesInvalides,
    ErreurMetier,
    _erreur_champ,
    email_entreprise,
)
from quali_formation.verification_email import echec_simule

logger = logging.getLogger(__name__)

EMAIL_INVALIDE = 'Indiquez une adresse e-mail valide.'
ECHEC_ENVOI = 'L’e-mail n’a pas pu partir. Réessayez dans quelques minutes.'
FEUILLES = 'Feuilles d’émargement.pdf'


class EnvoiImpossible(ErreurMetier):
    """502 : le serveur e-mail n'a pas pris l'e-mail ; rien n'est enregistré (pas de numéro consommé)."""

    def __init__(self):
        super().__init__('ENVOI_IMPOSSIBLE', ECHEC_ENVOI, 502)


def numero_suivant(numeros, prefixe):
    """« <prefixe>NNNN » : numéro suivant parmi `numeros` (4 chiffres, sans trou) ; aussi pour les avoirs (SCRUM-293)."""
    suffixes = (n[len(prefixe):] for n in numeros if n.startswith(prefixe))
    dernier = max((int(x) for x in suffixes if x.isdigit()), default=0)
    return f'{prefixe}{dernier + 1:04d}'


def prochain_numero(organisme, annee):
    """FAC-AAAA-NNNN : numéro suivant de l'organisme pour l'année. À appeler dans une transaction qui a verrouillé
    l'organisme."""
    prefixe = f'FAC-{annee}-'
    numeros = Facture.objects.filter(organisme=organisme, numero__startswith=prefixe).values_list('numero', flat=True)
    return numero_suivant(numeros, prefixe)


def _titre(numero):
    return f'Facture {numero}'


# SCRUM-291 : France Travail et CPF : pas d'e-mail, la facture se dépose (ou se déclare) sur le site du financeur
DEPOT_SEUL = {Facture.TypeClient.FRANCE_TRAVAIL: 'Cette facture se dépose sur Chorus Pro.',
              Facture.TypeClient.CPF: 'Cette facture se déclare sur EDOF.'}


def refuser_e_mail(facture):
    """409 DEPOT_SEUL pour une facture France Travail ou CPF (envoi ou relance par e-mail)."""
    if facture.type_client in DEPOT_SEUL:
        raise ErreurMetier('DEPOT_SEUL', DEPOT_SEUL[facture.type_client], 409)


def _adresse(facture):
    """E-mail du client : OPCO en subrogation (coordonnées gardées, SCRUM-301), entreprise (interlocuteur, sinon
    l'entreprise), sinon l'apprenant ; '' si aucun (France Travail et CPF : pas d'e-mail, SCRUM-291)."""
    if facture.type_client in DEPOT_SEUL:
        return ''
    if facture.subrogation:
        from quali_formation.subrogation import (
            email_opco,  # import ici : il importe la facturation
        )
        return email_opco(facture)
    if facture.entreprise_id:
        return email_entreprise(facture.entreprise)
    return (facture.apprenant.email or '').strip() if facture.apprenant_id else ''


def _noms(facture):
    return [f'{ligne.apprenant.prenom} {ligne.apprenant.nom}' for ligne in facture.lignes.all()]


def _objet(facture, numero):
    noms = _noms(facture)
    qui = f'{len(noms)} salariés' if len(noms) > 1 else ''.join(noms)
    return f'{_titre(numero)} · Formation {facture.session.formation.intitule} · {qui}'


def _nom_opco(facture):
    """L'OPCO qui prend en charge : la raison sociale de la facture liée à l'OPCO, sinon le financeur."""
    liee = facture.facture_liee
    return liee.client_nom if liee is not None and liee.subrogation else facture.financeur


def _phrase_financeur(facture):
    """SCRUM-301 : subrogation (« pour le compte de »), reste à charge, ou remboursement par l'OPCO (SCRUM-290)."""
    if facture.subrogation:
        entreprise = facture.pour_le_compte_de.raison_sociale if facture.pour_le_compte_de_id else ''
        return [(f'Facture établie pour le compte de {entreprise} (subrogation de paiement). Les certificats de réalisation '
                'et les feuilles d’émargement sont joints.')]
    if facture.reste_a_charge:
        return [f'Cette facture correspond au reste à charge, après la prise en charge de {_nom_opco(facture)}.']
    if facture.type_client == Facture.TypeClient.ENTREPRISE and facture.financeur:
        return [('Les certificats de réalisation et les feuilles d’émargement sont joints pour votre demande de '
                f'remboursement auprès de {facture.financeur}.')]
    return []


def _message(facture, numero):
    noms = _noms(facture)
    salaries = ('salariés : ' if len(noms) > 1 else '') + ', '.join(noms)
    debut = facture.date_debut_formation or facture.session.date_debut
    fin = facture.date_fin_formation or facture.session.date_fin
    lignes = ['Bonjour,', '',
              (f'Veuillez trouver ci-joint la facture {numero} d’un montant de {montant_fr(facture.total_ttc)} pour la '
              f'formation « {facture.session.formation.intitule} » du {date_fr(debut)} au {date_fr(fin)} ({salaries}).')]
    lignes += _phrase_financeur(facture)
    lignes += ['', 'Cordialement,', facture.organisme.raison_sociale]
    return '\n'.join(lignes)


def _feuilles_cloturees(session):
    """Demi-journées clôturées de la session, dans l'ordre : une feuille PDF signée chacune (choix de la BA)."""
    return [f for f in session.feuilles_emargement.order_by('date', '-periode', 'id') if statut(f) == CLOTUREE]


def _facture_du_centre(utilisateur, facture_id, verrou=False):
    factures = Facture.objects.select_related('organisme', 'session__formation', 'entreprise', 'apprenant')
    if verrou:
        factures = factures.select_for_update(of=('self',))
    facture = factures.filter(pk=facture_id, organisme_id=utilisateur.organisme_id).first()
    if facture is None:
        raise ErreurMetier('FACTURE_INTROUVABLE', 'Facture introuvable', 404)
    if facture.statut != Facture.Statut.CREEE:
        raise ErreurMetier('FACTURE_DEJA_ENVOYEE', 'Cette facture a déjà été envoyée : rechargez la page.', 409)
    return facture


def _bloquer(facture):
    """400 ENVOI_BLOQUE (liste « blocages ») si les paramètres ou l'émargement empêchent l'envoi."""
    blocages = conditions_envoi(facture)
    if blocages:
        raise ErreurMetier('ENVOI_BLOQUE', 'Envoi impossible pour le moment.', 400, blocages=blocages)


class EnvoiFactureService:
    def preparer(self, utilisateur, facture_id):
        """GET /factures/<id>/envoi/ : blocages, numéro prévu (indicatif), À, objet, message et pièces jointes."""
        facture = _facture_du_centre(utilisateur, facture_id)
        refuser_e_mail(facture)
        numero = prochain_numero(facture.organisme, timezone.localdate().year)
        feuilles = _feuilles_cloturees(facture.session)
        pieces = [{'type': 'FACTURE', 'nom': f'{_titre(numero)}.pdf', 'obligatoire': True}]
        pieces += [{'type': 'CERTIFICAT', 'apprenant': ligne.apprenant_id,
                    'nom': f'Certificat de réalisation · {ligne.apprenant.prenom} {ligne.apprenant.nom}.pdf'}
                   for ligne in facture.lignes.select_related('apprenant').order_by('id')]
        if feuilles:
            pieces.append({'type': 'FEUILLES', 'nom': FEUILLES, 'nombre': len(feuilles)})
        return {'blocages': conditions_envoi(facture), 'numero_prevu': numero, 'a': _adresse(facture),
                'objet': _objet(facture, numero), 'message': _message(facture, numero), 'pieces_jointes': pieces}

    @staticmethod
    def _lire(donnees):
        """À (vérifié), objet, message, certificats cochés (apprenants) et feuilles (oui / non)."""
        donnees = donnees if isinstance(donnees, dict) else {}
        texte = {k: donnees.get(k).strip() if isinstance(donnees.get(k), str) else '' for k in ('a', 'objet', 'message')}
        try:
            validate_email(texte['a'])
        except ValidationError:
            raise DonneesInvalides([_erreur_champ('a', 'EMAIL_INVALIDE', EMAIL_INVALIDE)]) from None
        certificats = donnees.get('certificats') if isinstance(donnees.get('certificats'), list) else []
        return texte, set(certificats), donnees.get('feuilles') is True, donnees.get('numero_prevu')

    @staticmethod
    def _pieces(utilisateur, facture, pdf, certificats, feuilles):
        """Le PDF figé de la facture, les certificats cochés, les feuilles d'émargement signées (si cochées)."""
        pieces = [(nom_fichier(facture), pdf)]
        for ligne in facture.lignes.select_related('apprenant', 'apprenant__entreprise_cliente').order_by('id'):
            if ligne.apprenant_id in certificats:
                nom = f'Certificat de réalisation · {ligne.apprenant.prenom} {ligne.apprenant.nom}.pdf'
                pieces.append((nom, document_session_service.certificat(utilisateur, facture.session, ligne.apprenant)))
        if feuilles:
            for feuille in _feuilles_cloturees(facture.session):
                contenu, nom = fichier_feuille(feuille, 'pdf')
                pieces.append((nom, contenu))
        return pieces

    @staticmethod
    def _expedier(organisme, a, objet, message, pieces):
        """Depuis l'adresse du centre (réponses à cette adresse), comme les autres envois ; 502 si rien ne part."""
        if not organisme.email_envoi:
            raise ErreurMetier('ADRESSE_CENTRE', 'Renseignez l’adresse e-mail du centre (Paramètres › E-mails) pour envoyer '
                                                 'la facture.', 400)
        if not settings.ENVOI_EMAILS_ACTIF or echec_simule(a):
            raise EnvoiImpossible()
        email = EmailMessage(objet, message, from_email=organisme.email_envoi, to=[a], reply_to=[organisme.email_envoi])
        for nom, contenu in pieces:
            email.attach(nom, contenu, 'application/pdf')
        try:
            with mail.mailers.default as connexion:
                connexion.send_messages([email])
        except OSError as e:  # dont SMTPException ; jamais le message du serveur (adresses)
            logger.warning('Facture : e-mail refusé', extra={'errorType': type(e).__name__})
            raise EnvoiImpossible() from None

    @staticmethod
    def _tracer(utilisateur, facture, a, pdf, nom=None, fichier=None):
        """« Suivi des envois » : un envoi parti, avec l'élément FACTURE (`nom` : « Facture <n°> », ou « Relance
        facture <n°> » pour une relance, SCRUM-292), son destinataire et le PDF reçu."""
        maintenant = maintenant_paris()
        envoi = Envoi.objects.create(
            session=facture.session, date_envoi=maintenant.date(), heure_envoi=maintenant.time().replace(second=0, microsecond=0),
            mode=Envoi.Mode.AUTOMATIQUE, cree_par=utilisateur, date_programmation=maintenant, statut=Envoi.Statut.ENVOYE,
            date_envoi_reelle=maintenant)
        element = EnvoiElement.objects.create(envoi=envoi, type=EnvoiElement.Type.FACTURE, reference=str(facture.pk),
                                              nom=nom or _titre(facture.numero))
        entreprise = facture.entreprise or facture.pour_le_compte_de  # SCRUM-301 : l'OPCO paie pour l'entreprise
        categorie = EnvoiDestinataire.Categorie.ENTREPRISE if entreprise else EnvoiDestinataire.Categorie.APPRENANT
        destinataire = EnvoiDestinataire.objects.create(
            envoi=envoi, categorie=categorie, entreprise=entreprise, apprenant=None if entreprise else facture.apprenant,
            nom=facture.client_nom, email=a, statut=EnvoiDestinataire.Statut.ENVOYE, date_envoi=maintenant)
        DocumentEnvoye.objects.create(envoi=envoi, destinataire=destinataire, element=element, nom=fichier or nom_fichier(facture),
                                      fichier=pdf, date_envoi=maintenant)

    @staticmethod
    def attribuer(utilisateur, facture_id, **valeurs):
        """Dans une transaction : numéro définitif (organisme verrouillé), statut Envoyée, date d'envoi, échéance et PDF
        figé ; `valeurs` : champs en plus (SCRUM-301 : mode et n° de dépôt). Rend (facture, PDF)."""
        Organisme.objects.select_for_update().filter(pk=utilisateur.organisme_id).first()  # un numéro à la fois
        facture = _facture_du_centre(utilisateur, facture_id, verrou=True)
        _bloquer(facture)
        facture.date_envoi = timezone.localdate()
        facture.numero = prochain_numero(facture.organisme, facture.date_envoi.year)
        facture.statut = Facture.Statut.ENVOYEE
        facture.date_echeance = None
        facture.date_echeance = echeance(facture)
        for champ, valeur in valeurs.items():
            setattr(facture, champ, valeur)
        facture.save(update_fields=['date_envoi', 'numero', 'statut', 'date_echeance', *valeurs])
        return facture, bytes(figer_pdf(facture))

    def envoyer(self, utilisateur, facture_id, donnees):
        """POST /factures/<id>/envoyer/ : 409 déjà envoyée, 400 blocage ou adresse invalide, 502 e-mail refusé (rien
        n'est enregistré). Rend {numero, date_echeance}."""
        refuser_e_mail(_facture_du_centre(utilisateur, facture_id))
        texte, certificats, feuilles, numero_prevu = self._lire(donnees)
        with transaction.atomic():
            facture, pdf = self.attribuer(utilisateur, facture_id)
            if numero_prevu and numero_prevu != facture.numero:  # un autre envoi a pris le numéro prévu entre-temps
                texte = {k: v.replace(numero_prevu, facture.numero) for k, v in texte.items()}
            self._expedier(facture.organisme, texte['a'], texte['objet'], texte['message'],
                           self._pieces(utilisateur, facture, pdf, certificats, feuilles))
            self._tracer(utilisateur, facture, texte['a'], pdf)
        return {'numero': facture.numero, 'date_echeance': facture.date_echeance, 'date': date_facture(facture)}


envoi_facture_service = EnvoiFactureService()
