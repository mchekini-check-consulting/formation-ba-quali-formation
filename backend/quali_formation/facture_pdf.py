"""SCRUM-289 « Facture PDF conforme » : document de la facture (modèle « Classique » : fond blanc, texte noir, fines
lignes ; seul le tampon « ACQUITTÉE » est en couleur), avec les mentions obligatoires et les exigences des financeurs
(convention, bon de commande = n° de dossier OPCO, heures réalisées). Tout le texte vient de la base et est échappé.
Le PDF est figé à l'envoi (figer_pdf, appelée par SCRUM-290, puis par SCRUM-292 quand la facture est soldée) ; tant
qu'il ne l'est pas, il est généré à la demande avec les paramètres actuels."""

import re
from datetime import timedelta
from html import escape

from django.utils import timezone

from quali_formation.documents_session import (
    date_fr,
    montant_fr,
    nombre_fr,
    pdf_depuis_html,
)
from quali_formation.facturation import etat_facture, resume_facture
from quali_formation.models import Facture, Organisme, Paiement, Session
from quali_formation.services import ErreurMetier

SAUT = '<br/>'  # retour à la ligne dans un bloc du document
PROFESSIONNELS = (Facture.TypeClient.ENTREPRISE, Facture.TypeClient.OPCO, Facture.TypeClient.FRANCE_TRAVAIL)
MODALITES = {Session.Modalite.PRESENTIEL: 'présentiel', Session.Modalite.DISTANCIEL: 'à distance',
             Session.Modalite.MIXTE: 'mixte'}

CSS_FACTURE = '''
@page { size: A4; margin: 1.6cm 1.8cm; }
body { font-family: Helvetica, Arial, sans-serif; font-size: 9.5pt; line-height: 1.35; color: #111111; background: #FFFFFF; }
table { width: 100%; border-collapse: collapse; }
td, th { vertical-align: top; }
.titre { font-size: 20pt; font-weight: bold; letter-spacing: 2pt; text-align: right; }
.meta td { padding: 1pt 0; }
.meta td.cle { color: #555555; width: 45%; }
.lb { font-size: 8pt; font-weight: bold; letter-spacing: 1pt; color: #555555; text-transform: uppercase; margin-bottom: 3pt; }
.client { border: 1px solid #111111; padding: 7pt 9pt; }
.lignes { margin-top: 14pt; }
.lignes th { border-top: 1px solid #111111; border-bottom: 1px solid #111111; padding: 5pt 4pt; font-size: 7.5pt;
  text-align: left; text-transform: uppercase; }
.lignes td { border-bottom: 1px solid #CCCCCC; padding: 6pt 4pt; }
.lignes .n { text-align: right; white-space: nowrap; }
.petit { font-size: 8pt; color: #555555; }
.totaux td { padding: 2pt 0; }
.totaux td.v { text-align: right; white-space: nowrap; }
.totaux tr.ttc td { border-top: 2px solid #111111; padding-top: 4pt; font-weight: bold; font-size: 11pt; }
.tampon { margin-top: 10pt; border: 2px solid #15803D; color: #15803D; padding: 4pt 8pt; width: 170pt; text-align: center;
  font-weight: bold; font-size: 13pt; transform: rotate(-6deg); }
.tampon .petit { color: #15803D; font-weight: normal; }
.legal { margin-top: 18pt; border-top: 1px solid #111111; padding-top: 6pt; font-size: 7.5pt; color: #333333; }
.legal p { margin: 0 0 2pt 0; }
'''


def _e(valeur):
    return escape(str(valeur or ''))


def professionnel(facture):
    return facture.type_client in PROFESSIONNELS


def date_facture(facture):
    """Date d'envoi, sinon la date du jour (brouillon)."""
    return facture.date_envoi or timezone.localdate()


def echeance(facture):
    """Échéance enregistrée, sinon date de la facture + délai (30 jours, 45 jours, à réception)."""
    if facture.date_echeance:
        return facture.date_echeance
    jours = 0 if facture.delai_paiement == Organisme.DelaiPaiement.RECEPTION else int(facture.delai_paiement)
    return date_facture(facture) + timedelta(days=jours)


def _heures(valeur):
    return f'{nombre_fr(valeur)} h'


def _iban(iban):
    return ' '.join(iban[i:i + 4] for i in range(0, len(iban), 4))


def _ville_rcs(rcs):
    """« Lyon 123 456 789 » -> « Lyon »."""
    return re.split(r'\d', rcs, maxsplit=1)[0].strip()


def _organisme(o):
    """En-tête gauche : raison sociale, adresse, SIREN et RCS, NDA."""
    lignes = [f'<b>{_e(o.raison_sociale)}</b>', _e(o.adresse)]
    siren = ' · '.join(filter(None, (f'SIREN {_e(o.siret[:9])}' if o.siret else '',
                                     f'RCS {_e(_ville_rcs(o.rcs))}' if o.rcs else '')))
    if siren:
        lignes.append(siren)
    if o.numero_declaration_activite:
        lignes.append(f'NDA {_e(o.numero_declaration_activite)}')
    return SAUT.join(filter(None, lignes))


def _references(facture):
    """Convention (ou contrat d'un particulier) et bon de commande = n° de dossier OPCO (tous, pour une facture groupée)."""
    lignes = []
    if facture.numero_engagement:  # SCRUM-291 : France Travail
        lignes.append(f'N° d’engagement {_e(facture.numero_engagement)}')
    elif facture.numero_dossier_cpf:  # SCRUM-291 : CPF
        lignes.append(f'Dossier CPF {_e(facture.numero_dossier_cpf)}')
    elif facture.numero_convention:
        nature = 'Convention' if professionnel(facture) else 'Contrat'
        lignes.append(f'{nature} {_e(facture.numero_convention)}')
    dossiers = list(dict.fromkeys(ligne.numero_dossier_opco for ligne in facture.lignes.all() if ligne.numero_dossier_opco))
    if dossiers:
        lignes.append(f'Bon de commande : {_e(", ".join(dossiers))}')
    return SAUT.join(lignes) or '—'


def _client(facture):
    lignes = [f'<b>{_e(facture.client_nom)}</b>', _e(facture.client_adresse)]
    if professionnel(facture) and facture.client_siren:
        lignes.append(f'SIREN {_e(facture.client_siren)}')
    mention = _mention_subrogation(facture)
    if mention:
        lignes.append(f'<i class="petit">{mention}</i>')
    return SAUT.join(filter(None, lignes))


def _mention_subrogation(facture):
    """SCRUM-301 : « pour le compte de » l'entreprise (facture à l'OPCO), ou reste à charge après l'OPCO."""
    if facture.subrogation:
        entreprise = facture.pour_le_compte_de.raison_sociale if facture.pour_le_compte_de_id else ''
        return f'Facture établie pour le compte de {_e(entreprise)} – subrogation de paiement'
    liee = facture.facture_liee
    if facture.reste_a_charge and liee is not None:
        reference = f'facture {_e(liee.numero)}' if liee.numero else 'facture liée'
        return f'Reste à charge après prise en charge de {_e(liee.client_nom)} ({reference})'
    return ''


def _designation(facture, ligne):
    session = facture.session
    apprenant = ligne.apprenant
    lignes = [f'Formation « {_e(session.formation.intitule)} » — {_e(apprenant.prenom)} {_e(apprenant.nom)}']
    if ligne.numero_dossier_opco:
        lignes.append(f'<span class="petit">Dossier {_e(facture.financeur or "OPCO")} n° {_e(ligne.numero_dossier_opco)}</span>')
    debut = facture.date_debut_formation or session.date_debut
    fin = facture.date_fin_formation or session.date_fin
    lieu = ', '.join(filter(None, (MODALITES.get(session.modalite, ''),
                                   session.lieu if session.modalite != Session.Modalite.DISTANCIEL else '')))
    lignes.append(f'<span class="petit">Du {date_fr(debut)} au {date_fr(fin)} · {_e(lieu)}</span>')
    return SAUT.join(lignes)


def _montant(valeur, signe=1):
    """« 1 050,00 € » ; avoir (signe -1) : « −1 050,00 € » (vrai signe moins)."""
    return montant_fr(valeur * signe if valeur else valeur).replace('-', '−')  # jamais « −0,00 € »


def _tableau(facture, signe=1):
    lignes = ''.join(
        f'<tr><td>{_designation(facture, ligne)}</td><td class="n">{_heures(ligne.heures_prevues)}</td>'
        f'<td class="n"><b>{_heures(ligne.heures_realisees)}</b></td><td class="n">{_montant(ligne.montant_ht, signe)}</td></tr>'
        for ligne in facture.lignes.select_related('apprenant').order_by('id'))
    return ('<table class="lignes"><tr><th style="width:50%">Désignation</th><th class="n" style="width:14%">Durée prévue</th>'
            '<th class="n" style="width:18%">Heures réalisées</th><th class="n" style="width:18%">Montant HT</th></tr>'
            f'{lignes}</table>')


def _tampon(facture):
    """« ACQUITTÉE · le JJ/MM/AAAA · moyen » (dernier paiement), seulement pour une facture soldée."""
    if etat_facture(facture, timezone.localdate()) != 'PAYEE':
        return ''
    dernier = facture.paiements.order_by('-date', '-id').first()
    moyen = Paiement.Moyen(dernier.moyen).label.lower() if dernier else ''
    detail = ' · '.join(filter(None, (f'le {date_fr(dernier.date)}' if dernier else '', moyen)))
    return f'<div class="tampon">ACQUITTÉE<br/><span class="petit">{_e(detail)}</span></div>'


def _totaux(montants, o, signe=1):
    """Total HT, TVA (exonérée ou 20 %), Total TTC (« à payer » pour une facture) ; `montants` : facture ou avoir."""
    tva = 'TVA (exonérée)' if o.exonere_tva else 'TVA (20 %)'
    ttc = 'Total TTC à payer' if signe > 0 else 'Total TTC'
    return (f'<table class="totaux"><tr><td>Total HT</td><td class="v">{_montant(montants.total_ht, signe)}</td></tr>'
            f'<tr><td>{tva}</td><td class="v">{_montant(montants.total_tva, signe)}</td></tr>'
            f'<tr class="ttc"><td>{ttc}</td><td class="v">{_montant(montants.total_ttc, signe)}</td></tr></table>')


def _bas(gauche, totaux):
    return (f'<table style="margin-top:12pt"><tr><td style="width:55%;padding-right:18pt">{gauche}</td>'
            f'<td style="width:45%">{totaux}</td></tr></table>')


def _reglement_et_totaux(facture, o):
    reglement = f'<b>Règlement</b> par virement avant le {date_fr(echeance(facture))}'
    if o.iban or o.bic:
        reglement += SAUT + ' · '.join(filter(None, (f'IBAN {_e(_iban(o.iban))}' if o.iban else '',
                                                        f'BIC {_e(o.bic)}' if o.bic else '')))
    return _bas(reglement + _tampon(facture), _totaux(facture, o))


def _identite(o):
    """Dernière ligne des mentions : chaque morceau seulement s'il est rempli."""
    forme = Organisme.FormeJuridique(o.forme_juridique).label if o.forme_juridique else ''
    capital = f'au capital de {o.capital_social} €' if o.capital_social else ''
    morceaux = [o.raison_sociale, ' '.join(filter(None, (forme, capital))),
                f'SIRET {o.siret}' if o.siret else '', f'RCS {o.rcs}' if o.rcs else '',
                f'TVA intracommunautaire {o.tva_intracommunautaire}' if o.tva_intracommunautaire else '',
                (f'N° de déclaration d’activité {o.numero_declaration_activite} (cet enregistrement ne vaut pas agrément '
                 'de l’État)') if o.numero_declaration_activite else '']
    return _e(' · '.join(filter(None, morceaux)))


def _mentions(facture, o):
    penalites = f'En cas de retard de paiement, pénalités égales à {o.penalites_retard or "3 fois le taux d’intérêt légal"}'
    if professionnel(facture) and facture.type_client != Facture.TypeClient.FRANCE_TRAVAIL:  # SCRUM-291 : organisme public
        penalites += f' et indemnité forfaitaire pour frais de recouvrement de {nombre_fr(o.indemnite_recouvrement)} €'
    mentions = ['Exonération de TVA, article 261-4-4° a du CGI.' if o.exonere_tva else '',
                'Prestation de services. Escompte pour paiement anticipé : néant.', f'{penalites}.',
                'Pièces jointes : certificat de réalisation, feuilles d’émargement.']
    paragraphes = ''.join(f'<p>{_e(m)}</p>' for m in mentions if m)
    return f'<div class="legal">{paragraphes}<p>{_identite(o)}</p></div>'


def _entete(o, titre, meta):
    """Organisme à gauche ; à droite le titre (FACTURE, AVOIR) et ses lignes (N°, date…)."""
    lignes = ''.join(f'<tr><td class="cle">{cle}</td><td>{valeur}</td></tr>' for cle, valeur in meta)
    return (f'<table><tr><td style="width:58%">{_organisme(o)}</td><td style="width:42%">'
            f'<div class="titre">{titre}</div><table class="meta">{lignes}</table></td></tr></table>')


def _milieu(facture, references):
    return (f'<table style="margin-top:16pt"><tr><td style="width:50%;padding-right:18pt"><div class="lb">Références</div>'
            f'{references}</td><td style="width:50%"><div class="client"><div class="lb">Facturé à</div>'
            f'{_client(facture)}</div></td></tr></table>')


def html_facture(facture):
    """Le corps HTML du document (sans <html> ni styles : voir apercu_html et pdf_facture)."""
    o = facture.organisme
    numero = _e(facture.numero) if facture.numero else '(brouillon)'
    entete = _entete(o, 'FACTURE', (('N°', numero), ('Date', date_fr(date_facture(facture))),
                                    ('Échéance', date_fr(echeance(facture)))))
    return entete + _milieu(facture, _references(facture)) + _tableau(facture) + _reglement_et_totaux(facture, o) + _mentions(facture, o)


# ---- SCRUM-293 : avoir (annule une facture envoyée) ----

def html_avoir(avoir):
    """Même modèle que la facture : titre « AVOIR », « Annule la facture … », mêmes lignes et totaux en négatif, motif ;
    mêmes mentions légales, sans le règlement."""
    facture = avoir.facture
    o = facture.organisme
    annule = f'{_e(facture.numero)} du {date_fr(facture.date_envoi)}'
    entete = _entete(o, 'AVOIR', (('N°', _e(avoir.numero)), ('Date', date_fr(avoir.date)), ('Annule la facture', annule)))
    motif = f'<b>Motif :</b> {_e(avoir.get_motif_display())}'
    return (entete + _milieu(facture, _references(facture)) + _tableau(facture, -1) + _bas(motif, _totaux(avoir, o, -1))
            + _mentions(facture, o))


def nom_fichier_avoir(avoir):
    return f'Avoir {avoir.numero}.pdf'


def pdf_avoir(avoir):
    return pdf_depuis_html(html_avoir(avoir), titre=nom_fichier_avoir(avoir)[:-4], css=CSS_FACTURE)


def apercu_html(facture):
    """Document complet, pour l'aperçu dans la fenêtre de la facture (iframe isolée)."""
    return (f'<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>{CSS_FACTURE}'
            'body{margin:0;padding:28px 32px}</style></head>'
            f'<body>{html_facture(facture)}</body></html>')


def nom_fichier(facture):
    return f'Facture {facture.numero}.pdf' if facture.numero else 'Facture brouillon.pdf'


def pdf_facture(facture):
    """Le PDF de la facture, avec les paramètres actuels."""
    return pdf_depuis_html(html_facture(facture), titre=nom_fichier(facture)[:-4], css=CSS_FACTURE)


def figer_pdf(facture):
    """Génère le PDF et le garde dans la facture : il ne change plus, même si les paramètres changent (SCRUM-299 RG9).
    Appelée à l'envoi (SCRUM-290), puis quand la facture est soldée (SCRUM-292, tampon « ACQUITTÉE »)."""
    facture.fichier_pdf = pdf_facture(facture)
    facture.save(update_fields=['fichier_pdf'])
    return facture.fichier_pdf


def contenu_pdf(facture):
    """Le PDF figé s'il existe, sinon généré à la demande (brouillon)."""
    return bytes(facture.fichier_pdf) if facture.fichier_pdf else pdf_facture(facture)


class FactureService:
    """Fenêtre d'une facture (SCRUM-289) : informations, aperçu et PDF. 404 si la facture n'est pas au centre."""

    @staticmethod
    def _facture(utilisateur, facture_id):
        facture = (Facture.objects.filter(pk=facture_id, organisme_id=utilisateur.organisme_id)
                   .select_related('organisme', 'session__formation').prefetch_related('lignes__apprenant', 'paiements')
                   .first())
        if facture is None:
            raise ErreurMetier('FACTURE_INTROUVABLE', 'Facture introuvable', 404)
        return facture

    def lire(self, utilisateur, facture_id):
        """GET /factures/<id>/ : numéro, état, client, totaux, lignes et aperçu du document."""
        facture = self._facture(utilisateur, facture_id)
        lignes = [{'apprenant': f'{ligne.apprenant.prenom} {ligne.apprenant.nom}',
                   'heures_prevues': str(ligne.heures_prevues), 'heures_realisees': str(ligne.heures_realisees),
                   'numero_dossier_opco': ligne.numero_dossier_opco, 'montant_ht': str(ligne.montant_ht)}
                  for ligne in facture.lignes.all()]
        # SCRUM-292 : paiements reçus, dans l'ordre des dates (le reste à payer est dans le résumé : reste_ttc)
        paiements = [{'date': p.date, 'moyen': p.moyen, 'moyen_libelle': p.get_moyen_display(), 'montant': str(p.montant),
                      'reference': p.reference} for p in sorted(facture.paiements.all(), key=lambda p: (p.date, p.pk))]
        return {**resume_facture(facture, timezone.localdate()), 'statut': facture.statut,
                'total_tva': str(facture.total_tva), 'lignes': lignes, 'paiements': paiements,
                'apercu_html': apercu_html(facture)}

    def pdf(self, utilisateur, facture_id):
        """GET /factures/<id>/pdf/ : (contenu, nom du fichier)."""
        facture = self._facture(utilisateur, facture_id)
        return contenu_pdf(facture), nom_fichier(facture)


facture_service = FactureService()
