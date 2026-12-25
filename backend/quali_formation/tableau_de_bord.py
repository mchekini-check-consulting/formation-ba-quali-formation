"""SCRUM-281 « Tableau de bord : taux de remplissage et de présence calculés selon la période » (couche service).

Lecture seule. Pour la période choisie (RG02 : ce mois-ci, mois dernier, 3 derniers mois, cette année) et pour la
période précédente complète de même durée (RG05), deux taux sur les sessions de l'organisme du compte (RG11), non
annulées, rattachées à la période par leur date de fin (RG03) :
- remplissage = inscrits ÷ places × 100 (RG10, RG17), sessions sans nombre de places ignorées (RG18) ;
- présence = signatures des apprenants inscrits ÷ signatures attendues × 100 (RG20), une attendue par inscrit et par
  demi-journée passée (RG21 : date et heure de fin dépassées), feuilles ouvertes ou clôturées (RG22) ; ni la signature
  du formateur (RG23) ni une absence, même justifiée (RG24), ne comptent comme présence.
Arrondi à l'unité (RG19). Sans donnée : valeur vide et « aucune donnée » (RG08) ; période pas terminée : « provisoire »
(RG09).
SCRUM-300 : chiffre d'affaires HT de la période (factures envoyées, déposées ou déclarées, moins les avoirs de la
période), encaissé TTC (paiements de la période), et graphique des 6 derniers mois.
"""

from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Sum
from django.utils import timezone

from quali_formation.models import (
    Avoir,
    Facture,
    FeuilleEmargement,
    Paiement,
    Session,
    SignatureApprenant,
)
from quali_formation.services import ErreurMetier, formations_visibles

PERIODES = ('mois', 'dernier', 'trois', 'annee')
PERIODE_PAR_DEFAUT = 'mois'


def heure_actuelle():
    """Date et heure actuelles à Paris (fuseau du projet)."""
    return timezone.localtime()


def _debut_mois(jour, decalage=0):
    """Premier jour du mois de `jour`, décalé de `decalage` mois (négatif : en arrière)."""
    rang = jour.year * 12 + jour.month - 1 + decalage
    return date(rang // 12, rang % 12 + 1, 1)


def _fin_mois(jour, decalage=0):
    return _debut_mois(jour, decalage + 1) - timedelta(days=1)


def bornes(periode, aujourd_hui):
    """RG02 : (premier jour, dernier jour) de la période, et de la période précédente complète (RG05)."""
    if periode == 'mois':
        return (_debut_mois(aujourd_hui), _fin_mois(aujourd_hui)), (_debut_mois(aujourd_hui, -1), _fin_mois(aujourd_hui, -1))
    if periode == 'dernier':
        return ((_debut_mois(aujourd_hui, -1), _fin_mois(aujourd_hui, -1)),
                (_debut_mois(aujourd_hui, -2), _fin_mois(aujourd_hui, -2)))
    if periode == 'trois':
        return ((_debut_mois(aujourd_hui, -2), _fin_mois(aujourd_hui)),
                (_debut_mois(aujourd_hui, -5), _fin_mois(aujourd_hui, -3)))
    annee = aujourd_hui.year
    return (date(annee, 1, 1), date(annee, 12, 31)), (date(annee - 1, 1, 1), date(annee - 1, 12, 31))


def pourcentage(partie, total):
    """RG19 : partie ÷ total × 100 arrondi à l'unité (87,5 → 88) ; None sans total (aucune donnée)."""
    if not total:
        return None
    return (200 * partie + total) // (2 * total)


def _sessions(utilisateur, debut, fin):
    """RG03, RG11 : sessions de l'organisme, non annulées, dont la date de fin est dans la période."""
    return (Session.objects.filter(formation__in=formations_visibles(utilisateur), date_fin__gte=debut, date_fin__lte=fin)
            .exclude(statut=Session.Statut.ANNULEE))


def _inscrits(sessions):
    """RG10 : {session: ensemble des apprenants inscrits}."""
    inscrits = {s.pk: set() for s in sessions}
    for session_id, apprenant_id in Session.apprenants.through.objects.filter(
            session__in=sessions).values_list('session_id', 'apprenant_id'):
        inscrits[session_id].add(apprenant_id)
    return inscrits


def remplissage(sessions, inscrits):
    """RG17, RG18 : inscrits ÷ places des sessions qui ont un nombre de places."""
    avec_places = [s for s in sessions if s.nombre_places]
    return pourcentage(sum(len(inscrits[s.pk]) for s in avec_places), sum(s.nombre_places for s in avec_places))


def presence(sessions, inscrits, maintenant):
    """RG20 à RG24 : signatures des inscrits ÷ (inscrits × demi-journées passées)."""
    passees = [f for f in FeuilleEmargement.objects.filter(session__in=sessions)
               if datetime.combine(f.date, f.heure_fin) < maintenant]
    attendues = sum(len(inscrits[f.session_id]) for f in passees)
    session_de = {f.pk: f.session_id for f in passees}
    signees = sum(1 for feuille_id, apprenant_id in SignatureApprenant.objects.filter(
        feuille__in=passees).values_list('feuille_id', 'apprenant_id') if apprenant_id in inscrits[session_de[feuille_id]])
    return pourcentage(signees, attendues)


def _taux(utilisateur, debut, fin, maintenant):
    sessions = list(_sessions(utilisateur, debut, fin))
    inscrits = _inscrits(sessions)
    return remplissage(sessions, inscrits), presence(sessions, inscrits, maintenant)


# ---- SCRUM-300 : chiffre d'affaires ----

MOIS = ('Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.')
ZERO = Decimal(0)


def _somme(lignes, champ):
    return lignes.aggregate(total=Sum(champ))['total'] or ZERO


def _euros(montant):
    """Arrondi à l'euro (RG19 des cartes) : 1 050,50 → 1 051."""
    return int(montant.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def chiffre_affaires(utilisateur, debut, fin):
    """(CA HT, il y a des factures ou des avoirs) : total HT des factures du centre envoyées (ou déposées, déclarées ;
    annulées ensuite par un avoir comprises) dont la date d'envoi est dans la période, moins les avoirs de la période.
    Brouillons exclus ; facture OPCO et reste à charge comptées toutes les deux."""
    factures = Facture.objects.filter(organisme_id=utilisateur.organisme_id, date_envoi__gte=debut, date_envoi__lte=fin,
                                      statut__in=(Facture.Statut.ENVOYEE, Facture.Statut.ANNULEE), numero__gt='')
    avoirs = Avoir.objects.filter(organisme_id=utilisateur.organisme_id, date__gte=debut, date__lte=fin)
    existe = factures.exists() or avoirs.exists()
    return _somme(factures, 'total_ht') - _somme(avoirs, 'total_ht'), existe


def encaisse(utilisateur, debut, fin):
    """Paiements reçus dans la période (TTC), arrondis au centime."""
    paiements = Paiement.objects.filter(facture__organisme_id=utilisateur.organisme_id, date__gte=debut, date__lte=fin)
    return _somme(paiements, 'montant').quantize(Decimal('0.01'))


def _carte_chiffre_affaires(utilisateur, periode_actuelle, periode_avant, provisoire):
    valeur, existe = chiffre_affaires(utilisateur, *periode_actuelle)
    precedente, existait = chiffre_affaires(utilisateur, *periode_avant)
    return {'valeur': _euros(valeur) if existe else None, 'precedente': _euros(precedente) if existait else None,
            'provisoire': provisoire, 'aucune_donnee': not existe, 'encaisse': str(encaisse(utilisateur, *periode_actuelle))}


class TableauDeBordService:
    def indicateurs(self, utilisateur, periode=PERIODE_PAR_DEFAUT, maintenant=None):
        """{periode, du, au, provisoire, remplissage: {valeur, precedente, provisoire, aucune_donnee}, presence: {…}} ;
        400 PERIODE_INVALIDE. `maintenant` : heure de Paris (par défaut, l'heure actuelle)."""
        if periode not in PERIODES:
            raise ErreurMetier('PERIODE_INVALIDE', 'Période inconnue : ce mois-ci, mois dernier, 3 derniers mois ou cette année.')
        maintenant = timezone.localtime(maintenant or heure_actuelle()).replace(tzinfo=None)
        (debut, fin), (debut_avant, fin_avant) = bornes(periode, maintenant.date())
        provisoire = maintenant.date() <= fin  # RG09 : la période n'est pas terminée
        actuels = _taux(utilisateur, debut, fin, maintenant)
        precedents = _taux(utilisateur, debut_avant, fin_avant, maintenant)

        def taux(i):
            return {'valeur': actuels[i], 'precedente': precedents[i], 'provisoire': provisoire,
                    'aucune_donnee': actuels[i] is None}

        return {'periode': periode, 'du': debut.isoformat(), 'au': fin.isoformat(), 'provisoire': provisoire,
                'remplissage': taux(0), 'presence': taux(1),
                'chiffre_affaires': _carte_chiffre_affaires(utilisateur, (debut, fin), (debut_avant, fin_avant), provisoire)}

    def graphique_chiffre_affaires(self, utilisateur, aujourd_hui=None):
        """SCRUM-300 : les 6 derniers mois, du plus ancien au mois en cours : [{mois: 'AAAA-MM', libelle, realise (CA
        HT du mois, arrondi à l'euro), prevu (mois en cours : total HT des factures « Créées », sinon 0)}]."""
        aujourd_hui = aujourd_hui or heure_actuelle().date()
        brouillons = Facture.objects.filter(organisme_id=utilisateur.organisme_id, statut=Facture.Statut.CREEE)
        resultat = []
        for decalage in range(-5, 1):
            debut = _debut_mois(aujourd_hui, decalage)
            realise, _ = chiffre_affaires(utilisateur, debut, _fin_mois(aujourd_hui, decalage))
            resultat.append({'mois': f'{debut:%Y-%m}', 'libelle': MOIS[debut.month - 1], 'realise': _euros(realise),
                             'prevu': _euros(_somme(brouillons, 'total_ht')) if decalage == 0 else 0})
        return resultat


tableau_de_bord_service = TableauDeBordService()
