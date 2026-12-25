"""SCRUM-301 « Déposer sur le portail de l'OPCO » et SCRUM-291 « Déposer sur Chorus Pro » (France Travail) /
« Déclarer la réalisation sur EDOF » (CPF) (couche service) : le logiciel n'est pas relié à ces sites ; le gestionnaire
télécharge les pièces, les dépose lui-même, puis confirme. La facture reçoit alors son numéro, comme à l'envoi par
e-mail (SCRUM-290), mais aucun e-mail ne part ; le dépôt est tracé dans « Suivi des envois »."""

import html

from django.db import transaction
from django.utils import timezone

from quali_formation.documents_session import (
    date_fr,
    document_session_service,
    pdf_depuis_html,
)
from quali_formation.emargement_heures import format_heures, heures_de_la_session
from quali_formation.emargement_pdf import _image, _presence
from quali_formation.envoi_facture import (
    _facture_du_centre,
    _feuilles_cloturees,
    envoi_facture_service,
    prochain_numero,
)
from quali_formation.facturation import (
    _texte,
    conditions_envoi,
    structure_france_travail,
)
from quali_formation.facture_pdf import nom_fichier
from quali_formation.models import (
    DocumentGenere,
    Facture,
    SignatureApprenant,
    TypeModele,
)
from quali_formation.services import ErreurMetier
from quali_formation.subrogation import email_opco

# Mode de dépôt selon le client de la facture, et le site à ouvrir (aucune adresse connue pour les portails des OPCO)
MODES = {Facture.TypeClient.OPCO: Facture.ModeEnvoi.DEPOT_PORTAIL, Facture.TypeClient.FRANCE_TRAVAIL: Facture.ModeEnvoi.CHORUS_PRO,
         Facture.TypeClient.CPF: Facture.ModeEnvoi.EDOF}
SITES = {Facture.ModeEnvoi.DEPOT_PORTAIL: '', Facture.ModeEnvoi.CHORUS_PRO: 'https://chorus-pro.gouv.fr',
         Facture.ModeEnvoi.EDOF: 'https://www.of.moncompteformation.gouv.fr'}
ETATS_PRESENCE = 'États de présence signés par l’apprenant.pdf'


def _facture_a_deposer(utilisateur, facture_id):
    """Facture « Créée » du centre (404, 409 sinon) qui se dépose sur un site : OPCO en subrogation, France Travail ou
    CPF (409 sinon). Rend (facture, mode)."""
    facture = _facture_du_centre(utilisateur, facture_id)
    mode = MODES.get(facture.type_client)
    if mode is None:
        raise ErreurMetier('PAS_DE_DEPOT', 'Cette facture s’envoie par e-mail : elle ne se dépose pas sur un site.', 409)
    return facture, mode


def _salaries(facture):
    return [(ligne.apprenant, f'{ligne.apprenant.prenom} {ligne.apprenant.nom}', ligne.numero_dossier_opco)
            for ligne in facture.lignes.select_related('apprenant', 'apprenant__entreprise_cliente').order_by('id')]


def _certificat(facture, apprenant, nom):
    return {'nom': f'Certificat de réalisation · {nom}.pdf', 'url': f'/factures/{facture.pk}/depot/certificats/{apprenant.pk}/'}


def _bilan(facture):
    """« Bilan de fin de formation » : l'attestation de fin de formation générée pour l'apprenant ; sans lien si elle
    n'a pas été générée."""
    document = (DocumentGenere.objects.filter(session=facture.session, type=TypeModele.ATTESTATION, apprenant=facture.apprenant,
                                              fichier__isnull=False).order_by('-date_generation', '-id').first())
    url = f'/sessions/{facture.session_id}/documents/{document.pk}/pdf' if document else None
    return {'nom': 'Bilan de fin de formation.pdf', 'url': url}


def _pieces(facture, mode, numero):
    """Pièces à déposer : OPCO = facture, certificats, feuilles d'émargement ; Chorus Pro = facture, états de présence
    de l'apprenant, bilan ; EDOF = certificat de réalisation."""
    salaries = _salaries(facture)
    if mode == Facture.ModeEnvoi.EDOF:
        return [_certificat(facture, a, nom) for a, nom, _ in salaries]
    pieces = [{'nom': f'Facture {numero}.pdf', 'url': f'/factures/{facture.pk}/pdf/'}]
    if mode == Facture.ModeEnvoi.CHORUS_PRO:
        return [*pieces, {'nom': ETATS_PRESENCE, 'url': f'/factures/{facture.pk}/depot/presences/'}, _bilan(facture)]
    pieces += [_certificat(facture, a, nom) for a, nom, _ in salaries]
    return pieces + [{'nom': f'Feuille d’émargement {f.date:%d/%m/%Y} {f.get_periode_display().lower()}.pdf',
                      'url': f'/sessions/{facture.session_id}/emargement/{f.pk}/feuille.pdf'}
                     for f in _feuilles_cloturees(facture.session)]


def _financeur(facture, mode):
    """Rappel propre au site : structure et n° d'engagement (Chorus Pro), n° de dossier et heures (EDOF)."""
    if mode == Facture.ModeEnvoi.CHORUS_PRO:
        return {'structure': {'raison_sociale': facture.client_nom, 'siret': structure_france_travail(facture.organisme)['siret']},
                'numero_engagement': facture.numero_engagement}
    if mode == Facture.ModeEnvoi.EDOF:
        ligne = facture.lignes.first()
        return {'numero_dossier_cpf': facture.numero_dossier_cpf, 'duree_prevue_heures': _texte(facture.duree_prevue_heures),
                'heures_realisees': _texte(ligne.heures_realisees) if ligne else '0'}
    return {}


def html_presences(facture, apprenant):
    """« États de présence signés par l'apprenant » : une ligne par demi-journée de la session (présence, heures
    suivies et signature ; sans signature, son statut : absent, non émargée…), puis le total."""
    heures = heures_de_la_session(facture.session, apprenant)
    signatures = {s.feuille_id: s for s in SignatureApprenant.objects.filter(apprenant=apprenant, feuille__session=facture.session)}
    lignes = ''.join(
        f'<tr><td>{date_fr(feuille.date)}</td><td>{html.escape(feuille.get_periode_display())}</td>'
        f'<td>{_presence(feuille, signatures[feuille.pk]) if feuille.pk in signatures else html.escape(h["statut_libelle"])}</td>'
        f'<td>{format_heures(h["suivies"] or 0)}</td>'
        f'<td>{_image(signatures[feuille.pk].signature if feuille.pk in signatures else "")}</td></tr>'
        for feuille, h in heures['feuilles'])
    nom = html.escape(f'{apprenant.prenom} {apprenant.nom}')
    return (f'<h1>États de présence</h1><p><b>{nom}</b> · formation « {html.escape(facture.session.formation.intitule)} » '
            f'du {date_fr(facture.session.date_debut)} au {date_fr(facture.session.date_fin)}</p>'
            '<table class="signatures"><tr><th>Date</th><th>Demi-journée</th><th>Présence</th><th>Heures suivies</th>'
            f'<th>Signature</th></tr>{lignes}</table>'
            f'<p><b>Total : {format_heures(heures["suivies_arrondies"])}</b> suivies sur {format_heures(heures["prevues"])} prévues.</p>')


class DepotPortailService:
    def preparer(self, utilisateur, facture_id):
        """GET /factures/<id>/depot/ : mode, blocages, numéro prévu, client, « pour le compte de », salariés et dossiers,
        montant, pièces à télécharger (adresse de chacune, None si non disponible), site à ouvrir et rappel du
        financeur (SCRUM-291)."""
        facture, mode = _facture_a_deposer(utilisateur, facture_id)
        numero = prochain_numero(facture.organisme, timezone.localdate().year)
        return {'mode': mode, 'blocages': conditions_envoi(facture), 'numero_prevu': numero, 'opco': facture.client_nom,
                'pour_le_compte_de': facture.pour_le_compte_de.raison_sociale if facture.pour_le_compte_de_id else '',
                'montant_ttc': str(facture.total_ttc),
                'salaries': [{'nom': nom, 'dossier': d} for _, nom, d in _salaries(facture)],
                'pieces': _pieces(facture, mode, numero), 'portail_url': SITES[mode], **_financeur(facture, mode)}

    @staticmethod
    def certificat(utilisateur, facture_id, apprenant_id):
        """GET /factures/<id>/depot/certificats/<apprenant>/ : (PDF, nom) du certificat d'un salarié de la facture
        (généré pour lui s'il manque) ; 404 si ce n'est pas un salarié de cette facture."""
        facture, _ = _facture_a_deposer(utilisateur, facture_id)
        trouve = next(((a, nom) for a, nom, _ in _salaries(facture) if a.pk == apprenant_id), None)
        if trouve is None:
            raise ErreurMetier('APPRENANT_INTROUVABLE', 'Apprenant introuvable', 404)
        apprenant, nom = trouve
        return (document_session_service.certificat(utilisateur, facture.session, apprenant),
                f'Certificat de réalisation · {nom}.pdf')

    @staticmethod
    def presences(utilisateur, facture_id):
        """GET /factures/<id>/depot/presences/ (SCRUM-291, Chorus Pro) : (PDF, nom) des états de présence signés par
        l'apprenant de la facture ; 409 si la facture ne se dépose pas sur Chorus Pro."""
        facture, mode = _facture_a_deposer(utilisateur, facture_id)
        if mode != Facture.ModeEnvoi.CHORUS_PRO:
            raise ErreurMetier('PAS_DE_DEPOT', 'Les états de présence ne se déposent que sur Chorus Pro.', 409)
        return pdf_depuis_html(html_presences(facture, facture.apprenant), 'États de présence'), ETATS_PRESENCE

    def deposer(self, utilisateur, facture_id, donnees):
        """POST /factures/<id>/depot/ {numero_depot} : mêmes contrôles et même numéro que l'envoi (409 déjà envoyée,
        400 blocage), sans e-mail ; mode (portail, Chorus Pro, EDOF) et n° de dépôt gardés. Rend {numero,
        date_echeance, numero_depot}."""
        brut = donnees.get('numero_depot') if isinstance(donnees, dict) else ''
        numero_depot = brut.strip()[:100] if isinstance(brut, str) else ''
        _, mode = _facture_a_deposer(utilisateur, facture_id)
        with transaction.atomic():
            facture, pdf = envoi_facture_service.attribuer(utilisateur, facture_id, mode_envoi=mode, numero_depot=numero_depot)
            noms = {Facture.ModeEnvoi.DEPOT_PORTAIL: f'Facture {facture.numero} déposée sur le portail de {facture.client_nom}',
                    Facture.ModeEnvoi.CHORUS_PRO: f'Facture {facture.numero} déposée sur Chorus Pro',
                    Facture.ModeEnvoi.EDOF: f'Réalisation déclarée sur EDOF · facture {facture.numero}'}
            envoi_facture_service._tracer(utilisateur, facture, email_opco(facture), pdf, nom=noms[mode],
                                          fichier=nom_fichier(facture))
        return {'numero': facture.numero, 'date_echeance': facture.date_echeance, 'numero_depot': numero_depot}


depot_portail_service = DepotPortailService()
