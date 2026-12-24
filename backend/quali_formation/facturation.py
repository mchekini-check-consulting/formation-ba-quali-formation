"""SCRUM-287 « Onglet Facturation » (couche service) : prix d'un apprenant (réutilisé par la création d'une facture,
SCRUM-288), cartes « À facturer », « En attente de paiement », « Encaissé » et liste des factures de la session.
Les montants sont des Decimal arrondis au centime, renvoyés en texte (« 1050.00 ») ; l'écran les met en forme."""

import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.utils import timezone

from quali_formation.emargement import organisme_de
from quali_formation.models import Facture
from quali_formation.services import session_service

CENTIME = Decimal('0.01')
TAUX_TVA = Decimal('1.2')
ZERO = Decimal(0)


def _arrondi(montant):
    return montant.quantize(CENTIME, rounding=ROUND_HALF_UP)


def _texte(montant):
    return str(_arrondi(montant))


def _tarif(valeur):
    """« 1 200 », « 1 200,50 » -> Decimal ; vide ou pas un nombre -> 0."""
    texte = re.sub(r'[\s  €]', '', valeur if isinstance(valeur, str) else str(valeur or ''))
    try:
        tarif = Decimal(texte.replace(',', '.'))
    except InvalidOperation:
        return ZERO
    return tarif if tarif.is_finite() and tarif > 0 else ZERO


def nombre_de_jours(session):
    """Jours du planning (demi-journées des feuilles d'émargement), sinon du premier au dernier jour inclus."""
    jours = session.feuilles_emargement.values_list('date', flat=True).distinct().count()
    return jours or (session.date_fin - session.date_debut).days + 1


def prix_par_apprenant(session, organisme=None):
    """Prix HT d'un apprenant, d'après le bloc « Tarif et financement » de la formation : par apprenant, par jour
    (× jours de la session) ou par groupe (÷ apprenants de la session). Un tarif TTC d'un organisme non exonéré est
    ramené en HT (÷ 1,2). Arrondi au centime."""
    valeurs = session.formation.valeurs or {}
    prix = _tarif(valeurs.get('tarif'))
    unite = valeurs.get('unite')
    if unite == 'Par jour':
        prix *= nombre_de_jours(session)
    elif unite == 'Par groupe':
        prix /= max(session.apprenants.count(), 1)
    organisme = organisme or organisme_de(session)
    if valeurs.get('taxe') == 'TTC' and not organisme.exonere_tva:
        prix /= TAUX_TVA
    return _arrondi(prix)


def _montant_ttc(montant, **autres):
    """{montant_ttc, …} d'une carte de l'onglet."""
    return {'montant_ttc': _texte(montant), **autres}


def _paye(facture):
    return sum((p.montant for p in facture.paiements.all()), ZERO)


def _reste(facture):
    """Reste à payer TTC (jamais négatif)."""
    return max(facture.total_ttc - _paye(facture), ZERO)


def etat_facture(facture, aujourd_hui):
    """CREEE, PAYEE (tout est payé), PAYEE_PARTIE, EN_RETARD (échéance dépassée) ou ENVOYEE."""
    if facture.statut == Facture.Statut.CREEE:
        return 'CREEE'
    paye = _paye(facture)
    if paye >= facture.total_ttc:
        return 'PAYEE'
    if paye > 0:
        return 'PAYEE_PARTIE'
    if facture.date_echeance and facture.date_echeance < aujourd_hui:
        return 'EN_RETARD'
    return 'ENVOYEE'


def _facture(facture, aujourd_hui):
    paiements = list(facture.paiements.all())
    return {'id': facture.pk, 'numero': facture.numero or None, 'type_client': facture.type_client,
            'client_nom': facture.client_nom,
            'salaries': [f'{ligne.apprenant.prenom} {ligne.apprenant.nom}' for ligne in facture.lignes.all()],
            'montant_ht': _texte(facture.total_ht), 'montant_ttc': _texte(facture.total_ttc),
            'reste_ttc': _texte(_reste(facture)),
            'etat': etat_facture(facture, aujourd_hui), 'date_envoi': facture.date_envoi,
            'date_echeance': facture.date_echeance,
            'date_dernier_paiement': max((p.date for p in paiements), default=None),
            'date_relance': facture.date_relance}


class FacturationService:
    def onglet(self, utilisateur, session_id):
        """GET /sessions/<id>/facturation/ : paramètres d'affichage, 3 cartes et factures non annulées (les plus
        récentes d'abord) ; 404 SESSION_INTROUVABLE si la session n'est pas au centre du compte."""
        session = session_service._session_du_centre(utilisateur, session_id)
        organisme = utilisateur.organisme
        aujourd_hui = timezone.localdate()
        factures = list(session.factures.exclude(statut=Facture.Statut.ANNULEE)
                        .prefetch_related('lignes__apprenant', 'paiements').order_by('-date_creation', '-id'))
        envoyees = [f for f in factures if f.statut == Facture.Statut.ENVOYEE]
        factures_ttc = sum((f.total_ttc for f in envoyees), ZERO)
        encaisse = sum((_paye(f) for f in factures), ZERO)
        en_retard = [f for f in envoyees if f.date_echeance and f.date_echeance < aujourd_hui]
        return {'affichage_montants': organisme.affichage_montants, 'exonere_tva': organisme.exonere_tva,
                'session_annulee': session.statut == session.Statut.ANNULEE,
                'a_facturer': self._a_facturer(session, organisme, factures),
                'en_attente': _montant_ttc(sum(map(_reste, envoyees), ZERO),
                                           montant_retard_ttc=_texte(sum(map(_reste, en_retard), ZERO))),
                'encaisse': _montant_ttc(encaisse,
                                         pourcentage=round(encaisse * 100 / factures_ttc) if factures_ttc else None),
                'factures': [_facture(f, aujourd_hui) for f in factures]}

    @staticmethod
    def _a_facturer(session, organisme, factures):
        """Apprenants de la session sans ligne dans une facture non annulée, au prix d'un apprenant."""
        factures_ids = {ligne.apprenant_id for f in factures for ligne in f.lignes.all()}
        nombre = sum(1 for a in session.apprenants.all() if a.pk not in factures_ids)
        montant_ht = prix_par_apprenant(session, organisme) * nombre
        montant_ttc = montant_ht if organisme.exonere_tva else montant_ht * TAUX_TVA
        return {'montant_ht': _texte(montant_ht), **_montant_ttc(montant_ttc), 'nombre_apprenants': nombre}


facturation_service = FacturationService()
