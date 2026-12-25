"""SCRUM-302 « Exporter les factures et les paiements pour le comptable » (couche service) : sur une période, les
factures envoyées (avec un numéro ; jamais les brouillons), les avoirs et les paiements du centre, de toutes les
sessions ou d'une seule, en Excel (un fichier, deux onglets) ou en CSV (deux fichiers dans un .zip, séparateur « ; »,
UTF-8 avec BOM pour Excel). Réservé au gestionnaire. Journal : qui, période, format, session et nombre de lignes,
jamais les clients ni les montants."""

import io
import unicodedata
import zipfile
from datetime import date
from decimal import Decimal

import openpyxl
from django.utils import timezone
from openpyxl.styles import Font

from quali_formation.documents_session import date_fr
from quali_formation.facturation import etat_facture
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Avoir, Facture, Paiement
from quali_formation.parametres_emails import centre_du_gestionnaire
from quali_formation.services import (
    DonneesInvalides,
    ErreurMetier,
    _erreur_champ,
    session_service,
)

FORMATS = ('xlsx', 'csv')
FACTURES_ET_AVOIRS = 'Factures et avoirs'
COLONNES_FACTURES = ('N°', 'Type', 'Date', 'Client', 'SIREN client', 'Session', 'Formation', 'Montant HT', 'TVA',
                     'Montant TTC', 'Statut', 'Facture liée')
COLONNES_PAIEMENTS = ('Date', 'N° de facture', 'Client', 'Montant', 'Moyen', 'Référence')
MONTANTS_FACTURES = (7, 8, 9)  # colonnes HT, TVA, TTC (à partir de 0)
STATUTS = {'ENVOYEE': 'Envoyée', 'EN_RETARD': 'En retard', 'PAYEE_PARTIE': 'Payée en partie', 'PAYEE': 'Payée'}
DATE_INVALIDE = 'Date invalide'


def _date(valeur):
    try:
        return date.fromisoformat(valeur) if isinstance(valeur, str) else None
    except ValueError:
        return None


def lire_demande(parametres):
    """(du, au, format) contrôlés ; 400 (liste « erreurs ») sinon."""
    du, au, format_fichier = _date(parametres.get('du')), _date(parametres.get('au')), parametres.get('format')
    erreurs = [_erreur_champ(champ, 'DATE_INVALIDE', DATE_INVALIDE) for champ, valeur in (('du', du), ('au', au)) if valeur is None]
    if du and au and au < du:
        erreurs.append(_erreur_champ('au', 'DATES_INVERSEES', 'La date de fin doit être après la date de début'))
    if format_fichier not in FORMATS:
        erreurs.append(_erreur_champ('format', 'FORMAT_INCONNU', 'Choisissez Excel (.xlsx) ou CSV.'))
    if erreurs:
        raise DonneesInvalides(erreurs)
    return du, au, format_fichier


def _session(facture):
    s = facture.session
    return f'{s.formation.intitule} du {date_fr(s.date_debut)} au {date_fr(s.date_fin)}'


def _ligne_facture(facture, aujourd_hui):
    statut = 'Annulée' if facture.statut == Facture.Statut.ANNULEE else STATUTS.get(etat_facture(facture, aujourd_hui), '')
    liee = facture.facture_liee.numero if facture.reste_a_charge and facture.facture_liee_id else ''
    return (facture.date_envoi, facture.numero, ('Facture', facture.client_nom, facture.client_siren, _session(facture),
            facture.session.formation.intitule, facture.total_ht, facture.total_tva, facture.total_ttc, statut, liee))


def _ligne_avoir(avoir):
    f = avoir.facture
    return (avoir.date, avoir.numero, ('Avoir', f.client_nom, f.client_siren, _session(f), f.session.formation.intitule,
            -avoir.total_ht, -avoir.total_tva, -avoir.total_ttc, '', f.numero))


def lignes(organisme, du, au, session=None):
    """(factures et avoirs, paiements) de la période : listes de tuples dans l'ordre des colonnes, triées par date (puis
    n° pour les factures et avoirs)."""
    factures = (Facture.objects.filter(organisme=organisme, date_envoi__gte=du, date_envoi__lte=au, numero__gt='')
                .select_related('session__formation', 'facture_liee').prefetch_related('paiements'))
    avoirs = Avoir.objects.filter(organisme=organisme, date__gte=du, date__lte=au).select_related('facture__session__formation')
    paiements = (Paiement.objects.filter(facture__organisme=organisme, date__gte=du, date__lte=au)
                 .select_related('facture').order_by('date', 'id'))
    if session is not None:
        factures, avoirs = factures.filter(session=session), avoirs.filter(facture__session=session)
        paiements = paiements.filter(facture__session=session)
    aujourd_hui = timezone.localdate()
    documents = sorted([_ligne_facture(f, aujourd_hui) for f in factures] + [_ligne_avoir(a) for a in avoirs],
                       key=lambda d: (d[0], d[1]))
    return ([(numero, type_, jour, *reste) for jour, numero, (type_, *reste) in documents],
            [(p.date, p.facture.numero, p.facture.client_nom, p.montant, p.get_moyen_display(), p.reference) for p in paiements])


# ---- Fichiers ----

def _onglet(classeur, titre, colonnes, donnees, montants, premier=False):
    feuille = classeur.active if premier else classeur.create_sheet()
    feuille.title = titre
    feuille.append(colonnes)
    for cellule in feuille[1]:
        cellule.font = Font(bold=True)
    feuille.freeze_panes = 'A2'
    for ligne in donnees:
        feuille.append(ligne)
    largeurs = [len(c) for c in colonnes]
    for ligne in feuille.iter_rows(min_row=2):
        for i, cellule in enumerate(ligne):
            if isinstance(cellule.value, date):
                cellule.number_format = 'DD/MM/YYYY'
            elif i in montants:
                cellule.number_format = '#,##0.00 "€"'
            largeurs[i] = max(largeurs[i], len(date_fr(cellule.value) if isinstance(cellule.value, date) else str(cellule.value or '')))
    for i, largeur in enumerate(largeurs):
        feuille.column_dimensions[feuille.cell(row=1, column=i + 1).column_letter].width = min(largeur + 2, 60)


def excel(documents, paiements):
    classeur = openpyxl.Workbook()
    _onglet(classeur, FACTURES_ET_AVOIRS, COLONNES_FACTURES, documents, MONTANTS_FACTURES, premier=True)
    _onglet(classeur, 'Paiements', COLONNES_PAIEMENTS, paiements, (3,))
    sortie = io.BytesIO()
    classeur.save(sortie)
    return sortie.getvalue()


def _texte_csv(valeur):
    """Date jj/mm/aaaa, montant avec une virgule (1050,00), texte entre guillemets s'il contient « ; », « " » ou un
    retour à la ligne."""
    if isinstance(valeur, date):
        return date_fr(valeur)
    if isinstance(valeur, Decimal):
        return f'{valeur:.2f}'.replace('.', ',')
    texte = str(valeur or '')
    return f'"{texte.replace(chr(34), chr(34) * 2)}"' if any(c in texte for c in ';"\r\n') else texte


def _csv(colonnes, donnees):
    """UTF-8 avec BOM (accents lisibles dans Excel), séparateur « ; », fin de ligne \\r\\n."""
    contenu = ''.join(';'.join(_texte_csv(v) for v in ligne) + '\r\n' for ligne in (colonnes, *donnees))
    return '﻿'.encode() + contenu.encode()


def archive_csv(documents, paiements):
    sortie = io.BytesIO()
    with zipfile.ZipFile(sortie, 'w', zipfile.ZIP_DEFLATED) as zip_:
        zip_.writestr('factures-et-avoirs.csv', _csv(COLONNES_FACTURES, documents))
        zip_.writestr('paiements.csv', _csv(COLONNES_PAIEMENTS, paiements))
    return sortie.getvalue()


def nom_fichier(du, au, format_fichier, session=None):
    """export-comptable[-<session>]-<période>.xlsx|.zip ; période AAAA-MM (un seul mois) ou AAAA-MM-JJ_AAAA-MM-JJ."""
    periode = f'{du:%Y-%m}' if (du.year, du.month) == (au.year, au.month) else f'{du.isoformat()}_{au.isoformat()}'
    morceaux = ['export-comptable']
    if session is not None:
        sans_accents = unicodedata.normalize('NFKD', session.formation.intitule).encode('ascii', 'ignore').decode()
        morceaux.append(''.join(c for c in sans_accents if c.isalnum() or c in '-_'))
    return f'{"-".join([*morceaux, periode])}.{"xlsx" if format_fichier == "xlsx" else "zip"}'


class ExportComptableService:
    @staticmethod
    def _session(utilisateur, session_id):
        """La session demandée, du centre (404 sinon, comme un numéro illisible) ; None : toutes les sessions."""
        if not session_id:
            return None
        if not str(session_id).isdigit():
            raise ErreurMetier('SESSION_INTROUVABLE', 'Session introuvable', 404)
        return session_service._session_du_centre(utilisateur, int(session_id))

    @log_metier("service", champs=["utilisateur.id", "parametres.du", "parametres.au", "parametres.format",
                                   "parametres.session", "resultat.lignes"], message="Export comptable téléchargé")
    def exporter(self, utilisateur, parametres):
        """GET /organisme/export-comptable/ : {contenu, nom, lignes} ; 400 dates ou format, 403 RESERVE_GESTIONNAIRE,
        404 session d'un autre centre."""
        organisme = centre_du_gestionnaire(utilisateur)
        du, au, format_fichier = lire_demande(parametres)
        session = self._session(utilisateur, parametres.get('session'))
        documents, paiements = lignes(organisme, du, au, session)
        contenu = excel(documents, paiements) if format_fichier == 'xlsx' else archive_csv(documents, paiements)
        return {'contenu': contenu, 'nom': nom_fichier(du, au, format_fichier, session), 'lignes': len(documents) + len(paiements)}


export_comptable_service = ExportComptableService()
