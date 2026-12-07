"""SCRUM-274 (RG-E33) : état de présence d'une session, en PDF ou en Excel, téléchargeable à tout moment par le compte
de l'organisme : une ligne par apprenant, une colonne par demi-journée (statut et heures suivies), le total par
apprenant (heures prévues, heures suivies arrondies au quart d'heure inférieur), les feuilles non émargées signalées.
Les heures viennent de emargement_heures (seule source). Données personnelles : jamais dans les journaux."""

import html
import io

import openpyxl
from django.utils import timezone
from openpyxl.styles import Alignment, Font, PatternFill

from quali_formation.documents_session import CSS_PDF, date_fr, pdf_depuis_html
from quali_formation.emargement import (
    NON_EMARGEE,
    RETIRE,
    _personne,
    organisme_de,
    statut,
    synchroniser,
)
from quali_formation.emargement_heures import format_heures, heures_de_la_session
from quali_formation.logging.log_metier import log_metier
from quali_formation.services import ErreurMetier, session_service

CHAMP_ORGANISME = 'utilisateur.organisme_id'
CSS_ETAT = '''
@page { size: A4 landscape; margin: 1.2cm 1.2cm; }
table.etat { width: 100%; border-collapse: collapse; font-size: 7.5pt; }
table.etat th, table.etat td { border: 1px solid #9CA3AF; padding: 2pt; text-align: center; vertical-align: middle; }
table.etat th { background-color: #F1F5F9; }
th.non-emargee { background-color: #FEE2E2; color: #991B1B; }
td.nom { text-align: left; font-weight: bold; }
p.note { font-size: 8pt; color: #4B5563; }
'''
MOIS_JOUR = ('Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim')


def _colonne(feuille):
    titre = f'{MOIS_JOUR[feuille.date.weekday()]} {feuille.date.strftime("%d/%m")} {feuille.get_periode_display().lower()}'
    return f'{titre} · non émargée' if feuille.statut_cache == NON_EMARGEE else titre


def _case(h):
    """« Présent · 3 h 30 », « Retard · arrivé à 10 h 12 · 2 h 18 », « Absent · 0 h 00 », « Retiré », « — »."""
    if h['statut'] == RETIRE:
        return 'Retiré'
    libelle = h['statut_libelle'] or '—'
    if h['depart_libelle']:
        libelle = f'{libelle} · {h["depart_libelle"]}'
    return f'{libelle} · {format_heures(h["suivies"])}' if h['suivies'] is not None else libelle


def donnees(session):
    """{feuilles, lignes, non_emargees} : les demi-journées de la session et, par apprenant inscrit, ses cases et ses
    totaux."""
    synchroniser(session)
    feuilles = list(session.feuilles_emargement.order_by('date', '-periode', 'id'))
    for feuille in feuilles:
        feuille.statut_cache = statut(feuille)
    lignes = []
    for apprenant in session.apprenants.order_by('nom', 'prenom', 'id'):
        heures = heures_de_la_session(session, apprenant)
        lignes.append({'nom': _personne(apprenant), 'cases': [_case(h) for _, h in heures['feuilles']],
                       'prevues': format_heures(heures['prevues']), 'suivies': format_heures(heures['suivies_arrondies'])})
    return {'feuilles': feuilles, 'lignes': lignes,
            'non_emargees': [_colonne(f).removesuffix(' · non émargée') for f in feuilles if f.statut_cache == NON_EMARGEE]}


def _entete(session):
    organisme = organisme_de(session)
    return (organisme.raison_sociale, session.formation.intitule,
            f'Du {date_fr(session.date_debut)} au {date_fr(session.date_fin)}',
            f'État au {timezone.localtime().strftime("%d/%m/%Y à %H:%M")}')


def _note(d):
    if not d['non_emargees']:
        return ''
    return (f'Feuilles non émargées (0 heure suivie) : {", ".join(d["non_emargees"])}. Heures suivies : total arrondi au '
            f'quart d’heure inférieur.')


def pdf(session):
    d = donnees(session)
    organisme, formation, dates, produit = (html.escape(x) for x in _entete(session))
    entetes = ''.join(f'<th class="{"non-emargee" if f.statut_cache == NON_EMARGEE else ""}">{html.escape(_colonne(f))}</th>'
                      for f in d['feuilles'])
    lignes = ''.join(f'<tr><td class="nom">{html.escape(ligne["nom"])}</td>'
                     + ''.join(f'<td>{html.escape(c)}</td>' for c in ligne['cases'])
                     + f'<td>{ligne["prevues"]}</td><td><b>{ligne["suivies"]}</b></td></tr>' for ligne in d['lignes'])
    contenu = (f'<h1>ÉTAT DE PRÉSENCE</h1><p><b>{organisme}</b> · {formation} · {dates}</p><p class="note">{produit}</p>'
               f'<table class="etat"><tr><th>Apprenant</th>{entetes}<th>Heures prévues</th><th>Heures suivies</th></tr>'
               f'{lignes}</table><p class="note">{html.escape(_note(d))}</p>')
    return pdf_depuis_html(contenu, 'État de présence', CSS_PDF + CSS_ETAT)


def excel(session):
    d = donnees(session)
    classeur = openpyxl.Workbook()
    feuille_xl = classeur.active
    feuille_xl.title = 'État de présence'
    for ligne in _entete(session):
        feuille_xl.append([ligne])
    feuille_xl['A1'].font = Font(bold=True, size=13)
    feuille_xl.append([])
    feuille_xl.append(['Apprenant', *(_colonne(f) for f in d['feuilles']), 'Heures prévues', 'Heures suivies'])
    titres = feuille_xl.max_row
    rouge = PatternFill('solid', fgColor='FEE2E2')
    for i, cellule in enumerate(feuille_xl[titres]):
        cellule.font = Font(bold=True)
        cellule.alignment = Alignment(wrap_text=True, vertical='center')
        if 0 < i <= len(d['feuilles']) and d['feuilles'][i - 1].statut_cache == NON_EMARGEE:
            cellule.fill = rouge
    for ligne in d['lignes']:
        feuille_xl.append([ligne['nom'], *ligne['cases'], ligne['prevues'], ligne['suivies']])
    if _note(d):
        feuille_xl.append([])
        feuille_xl.append([_note(d)])
    feuille_xl.column_dimensions['A'].width = 26
    for colonne in feuille_xl.iter_cols(min_col=2, max_col=len(d['feuilles']) + 3, min_row=titres, max_row=titres):
        feuille_xl.column_dimensions[colonne[0].column_letter].width = 22
    sortie = io.BytesIO()
    classeur.save(sortie)
    return sortie.getvalue()


class EtatPresenceService:
    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "format_fichier"],
                message="État de présence téléchargé")
    def fichier(self, utilisateur, session_id, format_fichier):
        """(octets, nom) de l'état de présence d'une session du centre (404 sinon), `format_fichier` : pdf ou xlsx."""
        if format_fichier not in ('pdf', 'xlsx'):
            raise ErreurMetier('FORMAT_INCONNU', 'Format inconnu : PDF ou Excel.', 404)
        session = session_service._session_du_centre(utilisateur, session_id)
        contenu = pdf(session) if format_fichier == 'pdf' else excel(session)
        return contenu, f'État de présence - {session.formation.intitule}.{format_fichier}'


etat_presence_service = EtatPresenceService()
