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
import re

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

# Présentation de la feuille (proposition Feuille-emargement-proposition.pdf). xhtml2pdf ne connaît ni flex ni grid :
# mise en page uniquement en tableaux. Le pied de page (date de production, page) est placé par le @frame « pied ».
CSS_FEUILLE = '''
@page { size: A4; margin: 1.6cm 1.8cm 2.8cm 1.8cm;
  @frame pied { -pdf-frame-content: pied; left: 1.8cm; right: 1.8cm; bottom: 0.8cm; height: 1.6cm; } }
table.entete-feuille { width: 100%; border-bottom: 2pt solid #0F766E; margin-bottom: 10pt; }
table.entete-feuille td { vertical-align: middle; padding-bottom: 6pt; }
td.initiales { width: 36pt; height: 36pt; background-color: #0F766E; color: #FFFFFF; font-size: 15pt;
  font-weight: bold; text-align: center; }
td.centre { padding-left: 8pt; font-size: 9pt; color: #475569; }
td.centre strong { font-size: 11pt; color: #111827; }
td.titre { width: 42%; text-align: right; }
td.titre h1 { font-size: 16pt; color: #0F766E; text-align: right; margin: 0; }
td.titre p { font-size: 9pt; color: #475569; text-align: right; margin: 2pt 0 0 0; }
table.infos { width: 100%; border-collapse: collapse; margin: 0 0 10pt 0; }
table.infos th, table.infos td { border: 1px solid #CBD5E1; padding: 5pt 6pt; text-align: left; font-size: 9.5pt; }
table.infos th { background-color: #F1F5F9; color: #475569; width: 15%; }
table.infos p { margin: 0; }
h2.partie { font-size: 11pt; margin: 10pt 0 4pt 0; }
table.signatures { width: 100%; border-collapse: collapse; margin: 0; }
table.signatures th { background-color: #0F766E; color: #FFFFFF; border: 1px solid #0F766E; padding: 5pt 6pt;
  text-align: left; font-size: 9.5pt; }
table.signatures td { border: 1px solid #CBD5E1; padding: 7pt 6pt; vertical-align: middle; font-size: 9.5pt; }
td.nom { width: 36%; font-weight: bold; }
td.presence { width: 28%; }
span.present { color: #0F766E; font-weight: bold; font-size: 9.5pt; }
span.retard { color: #B45309; font-weight: bold; font-size: 9.5pt; }
span.absent { color: #B91C1C; font-weight: bold; font-size: 9.5pt; }
span.detail { font-size: 8.5pt; color: #334155; }
span.remplacant { color: #B45309; font-size: 8.5pt; font-weight: bold; }
table.total { width: 100%; border-collapse: collapse; margin: 6pt 0 4pt 0; }
table.total td { border: 1px solid #CBD5E1; background-color: #F1F5F9; padding: 5pt 8pt; font-size: 9.5pt; }
table.pied { width: 100%; border-top: 1px solid #CBD5E1; }
table.pied td { font-size: 7.5pt; color: #64748B; padding-top: 4pt; vertical-align: top; }
td.page { width: 14%; text-align: right; }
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
    return f'<img src="{_e(signature)}" height="30" />' if signature else ''


def _presence(feuille, signature):
    """Colonne Présence : « Présent » et « signé à 9 h 04 », « Retard » et « arrivé à 10 h 12 », « parti à 11 h 30 »
    en plus s'il est parti avant la fin (RG-E15 à RG-E17), ou « Absent »."""
    if signature is None:
        libelle = statut_apprenant(feuille, signature)['statut_libelle'] or 'Absent'
        return f'<span class="absent">{_e(libelle)}</span>'
    heure = _lisible(timezone.localtime(signature.signee_le).time())
    titre, classe, detail = (('Retard', 'retard', f'arrivé à {heure}') if signature.en_retard
                             else ('Présent', 'present', f'signé à {heure}'))
    depart = (f'<br /><span class="detail">parti à {_lisible(signature.depart)}</span>' if signature.depart else '')
    return f'<span class="{classe}">{titre}</span><br /><span class="detail">{_e(detail)}</span>{depart}'


def tableau_apprenants(feuille):
    """Le tableau qui remplace {emargement_tableau} : apprenants de la feuille (sans les retirés) avec leur présence et
    leur signature, puis le total."""
    signatures = signatures_de(feuille)
    lignes = []
    for apprenant in apprenants_de(feuille):
        signature = signatures.get(apprenant.pk)
        lignes.append(f'<tr><td class="nom">{_e(_personne(apprenant))}</td>'
                      f'<td class="presence">{_presence(feuille, signature)}</td>'
                      f'<td>{_image(signature and signature.signature)}</td></tr>')
    presents = len(signatures)
    retards = sum(1 for s in signatures.values() if s.en_retard)
    dont = f' · dont {retards} en retard' if retards else ''
    return (f'<h2 class="partie">Apprenants</h2>'
            f'<table class="signatures"><tr><th>Apprenant</th><th>Présence</th><th>Signature</th></tr>'
            f'{"".join(lignes)}</table>'
            f'<table class="total"><tr><td><b>Présents : {presents}</b>{dont} &nbsp;|&nbsp; '
            f'<b>Absents : {len(lignes) - presents}</b> &nbsp;|&nbsp; Apprenants attendus : {len(lignes)}</td></tr>'
            f'</table>')


def tableau_formateur(feuille):
    remplacant = '<br /><span class="remplacant">Remplaçant</span>' if feuille.formateur_remplacant else ''
    ouverture = _lisible(timezone.localtime(feuille.ouverte_le).time()) if feuille.ouverte_le else '—'
    return (f'<h2 class="partie">Formateur</h2>'
            f'<table class="signatures"><tr><th>Formateur</th><th>Ouverture</th><th>Signature</th></tr>'
            f'<tr><td class="nom">{_e(_personne(feuille.formateur)) or "Aucun formateur"}{remplacant}</td>'
            f'<td class="presence">{ouverture}</td><td>{_image(feuille.signature_formateur)}</td></tr></table>')


def pied_feuille(produite_le):
    """Bas de chaque page : date de production et numéro de page."""
    moment = timezone.localtime(produite_le)
    return (f'<div id="pied"><table class="pied"><tr><td>Feuille produite par Quali-formation le '
            f'{moment.strftime("%d/%m/%Y")} à {_lisible(moment.time())} · signatures électroniques simples recueillies '
            f'dans Quali-formation ; preuves (date, heure, appareil, adresse IP) conservées au moins 3 ans.</td>'
            f'<td class="page">Page <pdf:pagenumber /> / <pdf:pagecount /></td></tr></table></div>')


def embleme(feuille):
    if not feuille.session.cofinancee_fse:
        return ''
    return ('<table class="fse"><tr><td class="drapeau"></td>'
            '<td class="fse-texte">Cofinancé par l’Union européenne</td></tr></table>')


# En-tête du modèle (bloc de l'éditeur : logo ou initiales, coordonnées), suivi du titre et de sa ligne : mis en page
# sur une ligne pour le PDF (initiales · centre · titre à droite). Le modèle reste celui de l'éditeur : un modèle
# personnalisé ou importé garde sa présentation s'il n'a pas cette forme.
ENTETE_FEUILLE = re.compile(r'<div class="eh"><span class="logo-ph">(.*?)</span><span>(.*?)</span></div>\s*'
                            r'<h1[^>]*>(.*?)</h1>(?:\s*<p[^>]*>(.*?)</p>)?', re.DOTALL)
TABLEAU_SANS_CLASSE = re.compile(r'<table(?![^>]*\bclass=)')


def _entete_pdf(m):
    logo, coordonnees, titre, sous_titre = m.groups()
    nom, _, reste = coordonnees.partition('<br>')
    return (f'<table class="entete-feuille"><tr><td class="initiales">{logo}</td>'
            f'<td class="centre"><strong>{nom}</strong>{"<br>" + reste if reste else ""}</td>'
            f'<td class="titre"><h1>{titre}</h1>{f"<p>{sous_titre}</p>" if sous_titre else ""}</td></tr></table>')


def mise_en_page_pdf(avant):
    """Le haut de la feuille pour le PDF : en-tête sur une ligne, tableaux du modèle avec bordures (classe infos)."""
    return TABLEAU_SANS_CLASSE.sub('<table class="infos"', ENTETE_FEUILLE.sub(_entete_pdf, avant, count=1))


def html_feuille(feuille):
    """RG-E23 : le modèle du lancement, rempli pour la demi-journée, avec le tableau des signatures à la place de
    {emargement_tableau} (à la fin s'il n'y est pas), le tableau du formateur et l'emblème FSE+."""
    from quali_formation.emargement_modele import (
        presentation,  # import ici : il importe emargement
    )
    parties = presentation(feuille)
    return (f'{mise_en_page_pdf(parties["avant"])}{tableau_apprenants(feuille)}{tableau_formateur(feuille)}'
            f'{parties["apres"]}{embleme(feuille)}')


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


# ---- Preuves à l'écran (onglet « Preuves » de la fenêtre de la feuille) ----

def masquer_ip(adresse):
    """Adresse IP en partie masquée pour l'écran : « 91.168.•••.12 » ; complète seulement dans le fichier téléchargé."""
    if not adresse:
        return '—'
    if ':' in adresse:  # IPv6 : premier et dernier groupes
        groupes = adresse.split(':')
        return f'{groupes[0]}:•••:{groupes[-1]}'
    morceaux = adresse.split('.')
    return '.'.join([*morceaux[:2], '•••', *morceaux[3:]]) if len(morceaux) == 4 else '•••'


def preuves_ecran(feuille):
    """RG-E24, à l'écran : {signatures, lignes} ; une ligne par signature (l'ouverture par le formateur d'abord) :
    signataire, rôle (« Formateur · ouverture », « Apprenant », « · retard »), heure, date, mode, appareil, adresse IP
    masquée. Feuille clôturée seulement, comme le fichier (409 PAS_CLOTUREE)."""
    if statut(feuille) != CLOTUREE:
        raise _refus('PAS_CLOTUREE', 'La feuille PDF et les preuves sont produites à la clôture de la demi-journée.', 409)
    lignes = []
    if feuille.ouverte_le:
        ouverte = timezone.localtime(feuille.ouverte_le)
        lignes.append({'signataire': _personne(feuille.formateur), 'role': 'Formateur · ouverture',
                       'heure': _lisible(ouverte.time()), 'date': ouverte.strftime('%d/%m/%Y'),
                       'mode': 'Écran formateur', 'appareil': '—', 'adresse_ip': '—', 'formateur': True})
    signatures = (SignatureApprenant.objects.filter(feuille=feuille, apprenant__in=apprenants_de(feuille))
                  .select_related('apprenant').order_by('signee_le', 'id'))
    for s in signatures:
        signee = timezone.localtime(s.signee_le)
        lignes.append({'signataire': _personne(s.apprenant), 'role': 'Apprenant · retard' if s.en_retard else 'Apprenant',
                       'heure': _lisible(signee.time()), 'date': signee.strftime('%d/%m/%Y'),
                       'mode': s.get_mode_display(), 'appareil': s.appareil or '—',
                       'adresse_ip': masquer_ip(s.adresse_ip), 'formateur': False})
    return {'signatures': len(lignes), 'lignes': lignes}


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
                                                              CSS_PDF + CSS_FEUILLE, pied_feuille(a)), a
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
