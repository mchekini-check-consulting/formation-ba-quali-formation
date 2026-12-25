"""SCRUM-293 « Annuler une facture par un avoir » (couche service) : une facture envoyée ne se supprime ni ne se modifie
jamais ; on l'annule par un avoir du même montant, n° AV-AAAA-NNNN (sans trou : gardé seulement si l'e-mail est parti),
PDF figé envoyé au destinataire de la facture et tracé dans « Suivi des envois ». La facture passe « Annulée » : ses
apprenants redeviennent à facturer (l'onglet et la création ignorent les factures annulées)."""

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import montant_fr
from quali_formation.envoi_facture import envoi_facture_service, numero_suivant
from quali_formation.facturation import etat_facture
from quali_formation.facture_pdf import nom_fichier_avoir, pdf_avoir
from quali_formation.models import Avoir, Facture, Organisme
from quali_formation.paiements import SANS_ADRESSE, _destinataire_envoi, _facture
from quali_formation.services import ErreurMetier

DEJA_PAYEE = 'Cette facture a déjà reçu un paiement : elle ne peut pas être annulée depuis le logiciel.'
DEJA_ANNULEE = 'Cette facture est déjà annulée.'
BROUILLON = 'Un brouillon ne s’annule pas : supprimez-le.'


def _verifier(facture, motif):
    """Facture envoyée, sans paiement (envoyée ou en retard), pas déjà annulée ; motif de la liste."""
    if facture.statut == Facture.Statut.ANNULEE:
        raise ErreurMetier('FACTURE_DEJA_ANNULEE', DEJA_ANNULEE, 409)
    if facture.statut != Facture.Statut.ENVOYEE:
        raise ErreurMetier('FACTURE_BROUILLON', BROUILLON, 409)
    if etat_facture(facture, timezone.localdate()) not in ('ENVOYEE', 'EN_RETARD'):
        raise ErreurMetier('FACTURE_PAYEE', DEJA_PAYEE, 409)
    if motif not in Avoir.Motif.values:
        raise ErreurMetier('MOTIF_INVALIDE', 'Choisissez un motif de la liste.')


class AvoirService:
    def creer(self, utilisateur, facture_id, donnees):
        """POST /factures/<id>/avoir/ {motif} : avoir créé, figé et envoyé, facture « Annulée » ; 409 (payée, annulée,
        brouillon), 400 motif ou adresse, 502 e-mail refusé (rien n'est enregistré). Rend {id, numero, facture}."""
        motif = donnees.get('motif') if isinstance(donnees, dict) else None
        with transaction.atomic():
            Organisme.objects.select_for_update().filter(pk=utilisateur.organisme_id).first()  # un numéro à la fois
            facture = _facture(utilisateur, facture_id, verrou=True)
            _verifier(facture, motif)
            a = _destinataire_envoi(facture)
            try:
                validate_email(a)
            except ValidationError:
                raise ErreurMetier('EMAIL_INVALIDE', SANS_ADRESSE) from None
            jour = timezone.localdate()
            numeros = Avoir.objects.filter(organisme=facture.organisme).values_list('numero', flat=True)
            avoir = Avoir.objects.create(
                organisme=facture.organisme, facture=facture, numero=numero_suivant(numeros, f'AV-{jour.year}-'),
                date=jour, motif=motif, total_ht=facture.total_ht, total_tva=facture.total_tva,
                total_ttc=facture.total_ttc, cree_par=utilisateur)
            facture.statut = Facture.Statut.ANNULEE
            facture.save(update_fields=['statut'])
            avoir.fichier_pdf = pdf_avoir(avoir)
            avoir.save(update_fields=['fichier_pdf'])
            pdf = bytes(avoir.fichier_pdf)
            objet = f'Avoir {avoir.numero} · annulation de la facture {facture.numero}'
            message = '\n'.join(['Bonjour,', '',
                                 (f'Veuillez trouver ci-joint l’avoir {avoir.numero} qui annule la facture {facture.numero} '
                                 f'd’un montant de {montant_fr(facture.total_ttc)}.'), '',
                                 'Cordialement,', facture.organisme.raison_sociale])
            envoi_facture_service._tracer(utilisateur, facture, a, pdf, nom=f'Avoir {avoir.numero}',
                                          fichier=nom_fichier_avoir(avoir))
            envoi_facture_service._expedier(facture.organisme, a, objet, message, [(nom_fichier_avoir(avoir), pdf)])
        return {'id': avoir.pk, 'numero': avoir.numero, 'facture': facture.numero}

    @staticmethod
    def pdf(utilisateur, avoir_id):
        """GET /avoirs/<id>/pdf/ : (contenu, nom) ; 404 si l'avoir n'est pas au centre."""
        avoir = Avoir.objects.filter(pk=avoir_id, organisme_id=utilisateur.organisme_id).first()
        if avoir is None or avoir.fichier_pdf is None:
            raise ErreurMetier('AVOIR_INTROUVABLE', 'Avoir introuvable', 404)
        return bytes(avoir.fichier_pdf), nom_fichier_avoir(avoir)


avoir_service = AvoirService()
