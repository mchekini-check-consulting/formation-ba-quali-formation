"""SCRUM-292 « Encaisser un paiement et suivre les retards » (couche service) : enregistrer un paiement reçu (partiel ou
complet ; soldée : PDF figé à nouveau, avec le tampon « ACQUITTÉE », SCRUM-289) et relancer à la main une facture en
retard (e-mail de rappel avec la facture, trace dans « Suivi des envois »). La date de chaque paiement est conservée."""

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import date_fr, montant_fr
from quali_formation.envoi_facture import (
    _adresse,
    _titre,
    envoi_facture_service,
    refuser_e_mail,
)
from quali_formation.facturation import ZERO, _date, _decimal, etat_facture
from quali_formation.facture_pdf import contenu_pdf, figer_pdf, nom_fichier
from quali_formation.models import EnvoiDestinataire, EnvoiElement, Facture, Paiement
from quali_formation.services import DonneesInvalides, ErreurMetier, _erreur_champ

SEULE_ENVOYEE = 'Seule une facture envoyée peut recevoir un paiement.'
PAS_EN_RETARD = 'Cette facture n’est pas en retard : elle ne peut pas être relancée.'
SANS_ADRESSE = 'Le client n’a pas d’adresse e-mail valide : complétez sa fiche.'


def _facture(utilisateur, facture_id, verrou=False):
    factures = Facture.objects.select_related('organisme', 'session__formation', 'entreprise', 'apprenant')
    if verrou:
        factures = factures.select_for_update(of=('self',))
    facture = factures.filter(pk=facture_id, organisme_id=utilisateur.organisme_id).first()
    if facture is None:
        raise ErreurMetier('FACTURE_INTROUVABLE', 'Facture introuvable', 404)
    return facture


def reste_a_payer(facture):
    """Total TTC moins les paiements déjà reçus (jamais négatif)."""
    recu = sum((p.montant for p in facture.paiements.all()), ZERO)
    return max(facture.total_ttc - recu, ZERO)


def _erreurs_paiement(facture, montant, jour, moyen, reste):
    """Montant > 0 et au plus le reste ; date ni future ni avant l'envoi ; moyen de la liste."""
    erreurs = []
    if montant is None or montant <= 0:
        erreurs.append(_erreur_champ('montant', 'MONTANT_INVALIDE', 'Indiquez un montant supérieur à 0.'))
    elif montant > reste:
        erreurs.append(_erreur_champ('montant', 'MONTANT_TROP_ELEVE', f'Le montant dépasse le reste à payer ({montant_fr(reste)}).'))
    if jour is None or jour > timezone.localdate():
        erreurs.append(_erreur_champ('date', 'DATE_INVALIDE', 'La date du paiement ne peut pas être dans le futur.'))
    elif facture.date_envoi and jour < facture.date_envoi:
        erreurs.append(_erreur_champ('date', 'DATE_INVALIDE',
                                     f'La date du paiement ne peut pas être avant l’envoi de la facture ({date_fr(facture.date_envoi)}).'))
    if moyen not in Paiement.Moyen.values:
        erreurs.append(_erreur_champ('moyen', 'CHOIX_INVALIDE', 'Choisissez un moyen de paiement de la liste.'))
    return erreurs


def _destinataire_envoi(facture):
    """Adresse à laquelle la facture a été envoyée (SCRUM-290), sinon celle du client aujourd'hui."""
    envoye = (EnvoiDestinataire.objects.filter(envoi__elements__type=EnvoiElement.Type.FACTURE,
                                               envoi__elements__reference=str(facture.pk), envoi__session=facture.session)
              .order_by('envoi__date_creation', 'id').values_list('email', flat=True).first())
    return (envoye or _adresse(facture)).strip()


def peut_etre_relancee(facture, aujourd_hui):
    """En retard, ou payée en partie avec l'échéance dépassée."""
    etat = etat_facture(facture, aujourd_hui)
    echue = bool(facture.date_echeance and facture.date_echeance < aujourd_hui)
    return etat == 'EN_RETARD' or (etat == 'PAYEE_PARTIE' and echue)


class PaiementService:
    def enregistrer(self, utilisateur, facture_id, donnees):
        """POST /factures/<id>/paiements/ {montant, date, moyen, reference} : 400 (liste « erreurs ») si une information
        est invalide, rien n'est enregistré. Facture soldée : PDF figé avec le tampon. Rend {reste_ttc, etat}."""
        donnees = donnees if isinstance(donnees, dict) else {}
        with transaction.atomic():
            facture = _facture(utilisateur, facture_id, verrou=True)
            if facture.statut != Facture.Statut.ENVOYEE:
                raise DonneesInvalides([_erreur_champ('facture', 'FACTURE_NON_ENVOYEE', SEULE_ENVOYEE)])
            reste = reste_a_payer(facture)
            montant, jour, moyen = _decimal(donnees.get('montant')), _date(donnees.get('date'), None), donnees.get('moyen')
            erreurs = _erreurs_paiement(facture, montant, jour, moyen, reste)
            if erreurs:
                raise DonneesInvalides(erreurs)
            reference = donnees.get('reference') if isinstance(donnees.get('reference'), str) else ''
            Paiement.objects.create(facture=facture, montant=montant, date=jour, moyen=moyen, reference=reference.strip()[:100],
                                    enregistre_par=utilisateur)
            if montant == reste:
                figer_pdf(facture)  # tampon « ACQUITTÉE · le <date> · <moyen> »
        return {'reste_ttc': str(reste - montant), 'etat': etat_facture(facture, timezone.localdate())}

    def relancer(self, utilisateur, facture_id):
        """POST /factures/<id>/relancer/ : e-mail de rappel avec la facture, au destinataire de l'envoi ; 409 si la
        facture n'est pas en retard ; 502 si l'e-mail ne part pas (rien n'est enregistré). Rend {date_relance}."""
        with transaction.atomic():
            facture = _facture(utilisateur, facture_id, verrou=True)
            aujourd_hui = timezone.localdate()
            if facture.statut != Facture.Statut.ENVOYEE or not peut_etre_relancee(facture, aujourd_hui):
                raise ErreurMetier('RELANCE_IMPOSSIBLE', PAS_EN_RETARD, 409)
            refuser_e_mail(facture)  # SCRUM-291 : France Travail et CPF se suivent sur leur site
            a = _destinataire_envoi(facture)
            try:
                validate_email(a)
            except ValidationError:
                raise ErreurMetier('EMAIL_INVALIDE', SANS_ADRESSE) from None
            echeance = date_fr(facture.date_echeance)
            objet = f'Rappel · {_titre(facture.numero)} · échue le {echeance}'
            message = '\n'.join([
                'Bonjour,', '',
                (f'Sauf erreur de notre part, la facture {facture.numero} d’un montant de {montant_fr(reste_a_payer(facture))}, '
                f'échue le {echeance}, n’a pas encore été réglée. Vous la trouverez ci-jointe.'),
                'Si le paiement a déjà été fait, merci de ne pas tenir compte de ce message.', '',
                'Cordialement,', facture.organisme.raison_sociale])
            pdf = contenu_pdf(facture)
            facture.date_relance = aujourd_hui
            facture.save(update_fields=['date_relance'])
            envoi_facture_service._tracer(utilisateur, facture, a, pdf, nom=f'Relance facture {facture.numero}')
            envoi_facture_service._expedier(facture.organisme, a, objet, message, [(nom_fichier(facture), pdf)])
        return {'date_relance': facture.date_relance}


paiement_service = PaiementService()
