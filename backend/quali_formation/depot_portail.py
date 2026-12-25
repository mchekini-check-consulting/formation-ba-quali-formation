"""SCRUM-301 « Déposer sur le portail de l'OPCO » (couche service) : le logiciel n'est pas relié aux portails des OPCO ;
le gestionnaire télécharge les pièces (facture, certificat de réalisation par salarié, feuilles d'émargement signées),
les dépose lui-même, puis confirme. La facture reçoit alors son numéro, comme à l'envoi par e-mail (SCRUM-290), mais
aucun e-mail ne part ; le dépôt est tracé dans « Suivi des envois »."""

from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import document_session_service
from quali_formation.envoi_facture import (
    _facture_du_centre,
    _feuilles_cloturees,
    envoi_facture_service,
    prochain_numero,
)
from quali_formation.facturation import conditions_envoi
from quali_formation.facture_pdf import nom_fichier
from quali_formation.models import Facture
from quali_formation.services import ErreurMetier
from quali_formation.subrogation import email_opco


def _facture_opco(utilisateur, facture_id):
    """Facture « Créée » du centre (404, 409 sinon), adressée à l'OPCO en subrogation (409 sinon)."""
    facture = _facture_du_centre(utilisateur, facture_id)
    if not facture.subrogation:
        raise ErreurMetier('PAS_SUBROGATION', 'Seule une facture adressée à l’OPCO se dépose sur son portail.', 409)
    return facture


def _salaries(facture):
    return [(ligne.apprenant, f'{ligne.apprenant.prenom} {ligne.apprenant.nom}', ligne.numero_dossier_opco)
            for ligne in facture.lignes.select_related('apprenant', 'apprenant__entreprise_cliente').order_by('id')]


class DepotPortailService:
    def preparer(self, utilisateur, facture_id):
        """GET /factures/<id>/depot/ : blocages, numéro prévu, OPCO, « pour le compte de », salariés et dossiers,
        montant, et les pièces à télécharger (adresse de chacune)."""
        facture = _facture_opco(utilisateur, facture_id)
        numero = prochain_numero(facture.organisme, timezone.localdate().year)
        salaries = _salaries(facture)
        pieces = [{'nom': f'Facture {numero}.pdf', 'url': f'/factures/{facture.pk}/pdf/'}]
        pieces += [{'nom': f'Certificat de réalisation · {nom}.pdf', 'url': f'/factures/{facture.pk}/depot/certificats/{a.pk}/'}
                   for a, nom, _ in salaries]
        pieces += [{'nom': f'Feuille d’émargement {f.date:%d/%m/%Y} {f.get_periode_display().lower()}.pdf',
                    'url': f'/sessions/{facture.session_id}/emargement/{f.pk}/feuille.pdf'}
                   for f in _feuilles_cloturees(facture.session)]
        return {'blocages': conditions_envoi(facture), 'numero_prevu': numero, 'opco': facture.client_nom,
                'pour_le_compte_de': facture.pour_le_compte_de.raison_sociale if facture.pour_le_compte_de_id else '',
                'montant_ttc': str(facture.total_ttc), 'salaries': [{'nom': nom, 'dossier': d} for _, nom, d in salaries],
                'pieces': pieces, 'portail_url': ''}  # pas d'adresse de portail connue : le bouton est masqué

    @staticmethod
    def certificat(utilisateur, facture_id, apprenant_id):
        """GET /factures/<id>/depot/certificats/<apprenant>/ : (PDF, nom) du certificat d'un salarié de la facture
        (généré pour lui s'il manque) ; 404 si ce n'est pas un salarié de cette facture."""
        facture = _facture_opco(utilisateur, facture_id)
        trouve = next(((a, nom) for a, nom, _ in _salaries(facture) if a.pk == apprenant_id), None)
        if trouve is None:
            raise ErreurMetier('APPRENANT_INTROUVABLE', 'Apprenant introuvable', 404)
        apprenant, nom = trouve
        return (document_session_service.certificat(utilisateur, facture.session, apprenant),
                f'Certificat de réalisation · {nom}.pdf')

    def deposer(self, utilisateur, facture_id, donnees):
        """POST /factures/<id>/depot/ {numero_depot} : mêmes contrôles et même numéro que l'envoi (409 déjà envoyée,
        400 blocage), sans e-mail ; mode « dépôt sur le portail » et n° de dépôt gardés. Rend {numero, date_echeance}."""
        brut = donnees.get('numero_depot') if isinstance(donnees, dict) else ''
        numero_depot = brut.strip()[:100] if isinstance(brut, str) else ''
        _facture_opco(utilisateur, facture_id)
        with transaction.atomic():
            facture, pdf = envoi_facture_service.attribuer(utilisateur, facture_id, mode_envoi=Facture.ModeEnvoi.DEPOT_PORTAIL,
                                                           numero_depot=numero_depot)
            opco = facture.client_nom
            envoi_facture_service._tracer(utilisateur, facture, email_opco(facture), pdf,
                                          nom=f'Facture {facture.numero} déposée sur le portail de {opco}',
                                          fichier=nom_fichier(facture))
        return {'numero': facture.numero, 'date_echeance': facture.date_echeance, 'numero_depot': numero_depot}


depot_portail_service = DepotPortailService()
