"""Émargement, lot D : SCRUM-271 (2/2, RG-E23 à RG-E25) : feuille PDF et fichier de preuves d'une demi-journée,
présences d'un apprenant.

- Feuille PDF (RG-E23) : produite une seule fois à la clôture, avec le modèle que la feuille avait au lancement
  (RG-E49, modele_contenu) ; {emargement_tableau} remplacé par une ligne par apprenant (nom, signature et heure, ou
  Retard / Parti / Absent ; sans les retirés, sans entreprise), le nombre de présents et d'absents, puis le tableau du
  formateur (« Remplaçant » s'il y a lieu) avec sa signature d'ouverture ; emblème « Cofinancé par l'Union
  européenne » si la session est cofinancée FSE+. Enregistrée, jamais régénérée ni modifiée.
- Preuves (RG-E24) : un PDF par demi-journée, produit à la clôture lui aussi : pour chaque signature, nom, date et
  heure du serveur, mode (QR code ou lien), appareil, adresse IP ; plus l'ouverture par le formateur.
- Les feuilles clôturées sans PDF (avant cette version, ou PDF impossible à la clôture) reçoivent leurs fichiers une
  seule fois : par la boucle de chaque minute, ou à la première demande ; jamais un fichier existant n'est refait.
- Rangement (RG-E25) : téléchargés par le gestionnaire seulement ; présences d'un apprenant pour sa fiche.

Données personnelles : jamais dans les journaux (seulement le numéro de feuille)."""

import html
import logging

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from quali_formation.documents_session import (
    CSS_PDF,
    PdfImpossible,
    date_fr,
    heure_fr,
    pdf_depuis_html,
)
from quali_formation.emargement import (
    CLOTUREE,
    EN_COURS,
    NON_EMARGEE,
    _lisible,
    _personne,
    _refus,
    apprenants_de,
    lieu_affiche,
    maintenant,
    organisme_de,
    signatures_de,
    statut,
    statut_apprenant,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Apprenant, FeuilleEmargement, SignatureApprenant

logger = logging.getLogger(__name__)

CSS_FEUILLE = '''
table.signatures { width: 100%; border-collapse: collapse; margin: 6pt 0; }
table.signatures th, table.signatures td { border: 1px solid #9CA3AF; padding: 4pt; text-align: left; vertical-align: middle; }
table.signatures th { background-color: #F1F5F9; font-size: 9pt; }
td.nom { width: 45%; }
td.etat { font-size: 9pt; }
p.bilan { margin: 6pt 0; font-weight: bold; }
p.remplacant { color: #B45309; font-size: 8.5pt; font-weight: bold; margin: 0; }
table.fse { margin-top: 10pt; }
td.drapeau { width: 30pt; height: 20pt; background-color: #003399; }
td.fse-texte { padding-left: 6pt; font-weight: bold; font-size: 9pt; }
table.preuves { width: 100%; border-collapse: collapse; margin: 6pt 0; font-size: 8pt; }
table.preuves th, table.preuves td { border: 1px solid #9CA3AF; padding: 3pt; text-align: left; vertical-align: top; }
table.preuves th { background-color: #F1F5F9; }
p.note { font-size: 8pt; color: #6B7280; }
'''


def _e(texte):
    return html.escape(str(texte or ''))


def _image(signature):
    """Signature dessinée (image PNG en data URL, contrôlée à la signature)."""
    return f'<img src="{_e(signature)}" height="34" />' if signature else ''


def _etat(feuille, signature):
    """« Présent · 9 h 04 », « Retard · arrivé à 10 h 12 », « … · Parti à 11 h 30 » ou « Absent » (RG-E15)."""
    s = statut_apprenant(feuille, signature)
    if signature is None:
        return s['statut_libelle'] or 'Absent'
    texte = (f'Présent · {_lisible(timezone.localtime(signature.signee_le).time())}' if not signature.en_retard
             else s['statut_libelle'])
    return f'{texte} · {s["depart_libelle"]}' if s['depart_libelle'] else texte


def tableau_apprenants(feuille):
    """Le tableau qui remplace {emargement_tableau} : apprenants de la feuille (sans les retirés), puis le bilan."""
    signatures = signatures_de(feuille)
    lignes = []
    for apprenant in apprenants_de(feuille):
        signature = signatures.get(apprenant.pk)
        lignes.append(f'<tr><td class="nom">{_e(_personne(apprenant))}</td><td>{_image(signature and signature.signature)}'
                      f'<p class="etat">{_e(_etat(feuille, signature))}</p></td></tr>')
    presents = len(signatures)
    absents = len(lignes) - presents
    return (f'<table class="signatures"><tr><th>Apprenant</th><th>Signature</th></tr>{"".join(lignes)}</table>'
            f'<p class="bilan">Présents : {presents} · Absents : {absents}</p>')


def tableau_formateur(feuille):
    remplacant = '<p class="remplacant">Remplaçant</p>' if feuille.formateur_remplacant else ''
    ouverture = (f'<p class="etat">Ouverture à {_lisible(timezone.localtime(feuille.ouverte_le).time())}</p>'
                 if feuille.ouverte_le else '')
    return (f'<table class="signatures"><tr><th>Formateur</th><th>Signature</th></tr>'
            f'<tr><td class="nom">{_e(_personne(feuille.formateur)) or "Aucun formateur"}{remplacant}</td>'
            f'<td>{_image(feuille.signature_formateur)}{ouverture}</td></tr></table>')


def embleme(feuille):
    if not feuille.session.cofinancee_fse:
        return ''
    return ('<table class="fse"><tr><td class="drapeau"></td>'
            '<td class="fse-texte">Cofinancé par l’Union européenne</td></tr></table>')


def html_feuille(feuille):
    """RG-E23 : le modèle du lancement, rempli pour la demi-journée, avec le tableau des signatures à la place de
    {emargement_tableau} (à la fin s'il n'y est pas), le tableau du formateur et l'emblème FSE+."""
    from quali_formation.emargement_modele import (
        presentation,  # import ici : il importe emargement
    )
    parties = presentation(feuille)
    return (f'{parties["avant"]}{tableau_apprenants(feuille)}{tableau_formateur(feuille)}{parties["apres"]}'
            f'{embleme(feuille)}')


def _date_heure(moment):
    local = timezone.localtime(moment)
    return f'{local.strftime("%d/%m/%Y")} à {local.strftime("%H:%M:%S")}'


def html_preuves(feuille):
    """RG-E24 : pour chaque signature, nom, date et heure du serveur, mode, appareil, adresse IP ; l'ouverture par le
    formateur en premier."""
    organisme = organisme_de(feuille.session)
    lignes = []
    if feuille.ouverte_le:
        lignes.append(f'<tr><td>{_e(_personne(feuille.formateur))}</td><td>Formateur (ouverture)</td>'
                      f'<td>{_date_heure(feuille.ouverte_le)}</td><td>{_e(feuille.get_ouverture_display())}</td>'
                      f'<td>—</td><td>—</td></tr>')
    signatures = (SignatureApprenant.objects.filter(feuille=feuille, apprenant__in=apprenants_de(feuille))
                  .select_related('apprenant').order_by('signee_le', 'id'))
    for s in signatures:
        depart = f'<br />Parti à {_lisible(s.depart)}' if s.depart else ''
        lignes.append(f'<tr><td>{_e(_personne(s.apprenant))}</td><td>Apprenant{depart}</td>'
                      f'<td>{_date_heure(s.signee_le)}</td><td>{_e(s.get_mode_display())}</td>'
                      f'<td>{_e(s.appareil) or "—"}</td><td>{_e(s.adresse_ip) or "—"}</td></tr>')
    absents = apprenants_de(feuille).count() - len(signatures)
    return (f'<h1>PREUVES DE SIGNATURE</h1><p><b>{_e(organisme.raison_sociale)}</b> · NDA '
            f'{_e(organisme.numero_declaration_activite) or "—"}</p>'
            f'<p>Formation : <b>{_e(feuille.session.formation.intitule)}</b></p>'
            f'<p>{date_fr(feuille.date)} · {_e(feuille.get_periode_display())} · {heure_fr(feuille.heure_debut)} – '
            f'{heure_fr(feuille.heure_fin)} · {_e(lieu_affiche(feuille))}</p>'
            f'<table class="preuves"><tr><th>Signataire</th><th>Rôle</th><th>Date et heure (serveur)</th><th>Mode</th>'
            f'<th>Appareil</th><th>Adresse IP</th></tr>{"".join(lignes)}</table>'
            f'<p>Absents (sans signature) : {absents}</p>'
            f'<p class="note">Clôturée le {_date_heure(feuille.cloturee_le)}'
            f'{" (automatiquement)" if feuille.cloture_auto else ""}. Document produit à la clôture ; il ne change '
            f'plus.</p>')


# ---- Production (une seule fois) ----

def _nom(feuille, quoi):
    jour = feuille.date.strftime('%d-%m-%Y')
    return f'{quoi} - {feuille.session.formation.intitule} - {jour} {feuille.get_periode_display().lower()}.pdf'


@log_metier("service", champs=["feuille_id"], message="Feuille d'émargement PDF et preuves produites")
def produire(feuille_id):
    """Produit ce qui manque (feuille PDF, preuves) d'une feuille clôturée, verrouillée pendant ce temps ; jamais un
    fichier existant n'est refait (RG-E23). Renvoie la liste de ce qui a été produit ; PDF impossible : rien n'est
    enregistré pour ce fichier (nouvel essai à la minute suivante)."""
    produits = []
    with transaction.atomic():
        feuille = (FeuilleEmargement.objects.select_for_update(of=('self',))
                   .select_related('session__formation', 'formateur').get(pk=feuille_id))
        if not feuille.cloturee_le:
            return produits
        a = maintenant()
        if feuille.pdf is None:
            try:
                feuille.pdf, feuille.pdf_le = pdf_depuis_html(html_feuille(feuille), 'Feuille d’émargement',
                                                              CSS_PDF + CSS_FEUILLE), a
                produits.append('pdf')
            except PdfImpossible:
                pass
        if feuille.preuves is None:
            try:
                feuille.preuves, feuille.preuves_le = pdf_depuis_html(html_preuves(feuille), 'Preuves de signature',
                                                                      CSS_PDF + CSS_FEUILLE), a
                produits.append('preuves')
            except PdfImpossible:
                pass
        if produits:
            feuille.save(update_fields=['pdf', 'pdf_le', 'preuves', 'preuves_le'])
    return produits


def produire_les_manquants():
    """Appelé chaque minute par la boucle des envois automatiques : feuilles clôturées sans PDF ou sans preuves
    (clôturées avant cette version, ou PDF impossible à la clôture). `produire` verrouille la feuille et vérifie de
    nouveau ce qui manque : deux serveurs ne produisent jamais deux fois le même fichier. Renvoie le nombre de feuilles
    complétées."""
    manquantes = (FeuilleEmargement.objects.filter(cloturee_le__isnull=False)
                  .filter(Q(pdf__isnull=True) | Q(preuves__isnull=True)).values_list('pk', flat=True))
    return sum(1 for pk in manquantes if produire(pk))


def apres_cloture(feuille):
    """RG-E23 : à la clôture, la feuille PDF et les preuves sont produites ; un échec ne bloque jamais la clôture
    (la boucle de chaque minute réessaie)."""
    try:
        produire(feuille.pk)
    except Exception as e:  # noqa: BLE001 : la clôture est faite, les fichiers viendront à la minute suivante
        # type d'erreur seulement (jamais le message, qui peut contenir des données personnelles)
        logger.warning('Feuille d’émargement PDF : production remise à plus tard', extra={'errorType': type(e).__name__})


def fichier(feuille, quoi):
    """(octets, nom) de la feuille PDF (`pdf`) ou des preuves (`preuves`) d'une feuille clôturée ; produits à la
    première demande s'ils manquent encore, jamais refaits ; 409 PAS_CLOTUREE avant la clôture."""
    if statut(feuille) != CLOTUREE:
        raise _refus('PAS_CLOTUREE', 'La feuille PDF et les preuves sont produites à la clôture de la demi-journée.', 409)
    if getattr(feuille, quoi) is None:
        produire(feuille.pk)
        feuille.refresh_from_db(fields=['pdf', 'preuves'])
    contenu = getattr(feuille, quoi)
    if contenu is None:
        raise _refus('PDF_IMPOSSIBLE', 'Le fichier n’a pas pu être produit. Réessayez dans une minute.', 503)
    return bytes(contenu), _nom(feuille, 'Feuille d’émargement' if quoi == 'pdf' else 'Preuves de signature')


# ---- Présences d'un apprenant (RG-E25, fiche de l'apprenant) ----

def presences(apprenant):
    """Les demi-journées des sessions de l'apprenant (sans celles d'où il a été retiré) déjà ouvertes, clôturées ou
    non émargées, de la plus récente à la plus ancienne, avec son statut (statut_apprenant)."""
    feuilles = (FeuilleEmargement.objects.filter(session__apprenants=apprenant).exclude(apprenants_retires=apprenant)
                .select_related('session__formation').order_by('-date', 'periode', 'id'))
    signatures = {s.feuille_id: s for s in SignatureApprenant.objects.filter(apprenant=apprenant)}
    lignes = []
    for feuille in feuilles:
        etat = statut(feuille)
        if etat not in (EN_COURS, CLOTUREE, NON_EMARGEE):
            continue
        signature = signatures.get(feuille.pk)
        ligne = {'feuille_id': feuille.pk, 'session_id': feuille.session_id, 'date': feuille.date,
                 'periode_libelle': feuille.get_periode_display(), 'formation': feuille.session.formation.intitule,
                 **statut_apprenant(feuille, signature)}
        if etat == NON_EMARGEE:
            ligne.update(statut='NON_EMARGEE', statut_libelle='Non émargée')
        if signature is not None:
            ligne['signe_a'] = heure_fr(timezone.localtime(signature.signee_le))
        lignes.append(ligne)
    return lignes


class PresencesService:
    @staticmethod
    def _apprenant(utilisateur, apprenant_id):
        apprenant = Apprenant.objects.filter(pk=apprenant_id, organisme_id=utilisateur.organisme_id).first()
        if utilisateur.organisme_id is None or apprenant is None:
            raise _refus('APPRENANT_INTROUVABLE', 'Apprenant introuvable', 404)
        return apprenant

    def presences(self, utilisateur, apprenant_id):
        """RG-E25 : la fiche de l'apprenant, côté organisme, montre ses présences (lecture, pas de log métier)."""
        apprenant = self._apprenant(utilisateur, apprenant_id)
        return {'apprenant': {'id': apprenant.pk, 'nom': _personne(apprenant)}, 'presences': presences(apprenant)}


presences_service = PresencesService()
