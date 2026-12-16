"""SCRUM-282 « Tableau de bord : actions à traiter calculées » (couche service).

Lecture seule, sans période (RG37) : tout ce qui attend une action aujourd'hui, dans les sessions de l'organisme du
compte, hors sessions annulées (RG11). Six catégories, de la plus urgente à la moins urgente (RG38) ; un élément n'est
compté que dans la première qui le concerne :
1. envois en échec : statut « Non envoyé » (RG40) ;
2. documents manquants : envois programmés qui attendent leur document (RG41) ;
3. envois en retard : envois programmés qui ont leur document, date conseillée dépassée ou reportés au lendemain (RG42) ;
4. signatures en attente : demandes Yousign en attente, ouvertes ou à signer par vous (RG43) ;
5. émargements à clôturer : feuilles ouvertes, pas clôturées, demi-journée terminée (RG44) ;
6. sessions peu remplies : début dans les 30 prochains jours, places renseignées, moins de 50 % prises (RG45).
Chaque élément donne sa session et l'onglet de la fiche à ouvrir (RG12). Total = somme des catégories (RG39).
"""

from datetime import datetime, timedelta

from django.db.models import Count
from django.utils import timezone

from quali_formation.arrivee_apprenant import nom_envoi
from quali_formation.models import DemandeSignature, Envoi, FeuilleEmargement, Session
from quali_formation.services import formations_visibles
from quali_formation.tableau_de_bord import heure_actuelle

JOURS_SESSIONS_PROCHES = 30  # RG45
SEUIL_REMPLISSAGE = 50  # RG45 : en %
SIGNATURES_EN_ATTENTE = (DemandeSignature.Statut.EN_ATTENTE, DemandeSignature.Statut.OUVERTE,
                         DemandeSignature.Statut.A_SIGNER_PAR_VOUS)  # RG43
PERIODES_FEUILLE = {FeuilleEmargement.Periode.MATIN: 'Matin', FeuilleEmargement.Periode.APRES_MIDI: 'Après-midi'}


def _date(jour):
    return jour.strftime('%d/%m/%Y')


def _element(session, nom, detail, onglet):
    """Un élément de la liste : sa session (nom de la formation et dates), son nom, son détail et l'onglet de la fiche."""
    return {'session': {'id': session.pk, 'intitule': session.formation.intitule, 'date_debut': session.date_debut.isoformat(),
                        'date_fin': session.date_fin.isoformat()},
            'nom': nom, 'detail': detail, 'onglet': onglet, 'lien': f'/sessions/{session.pk}'}


def _envois(sessions):
    return Envoi.objects.filter(session__in=sessions).select_related('session__formation').prefetch_related('elements')


def envois_en_echec(sessions):
    """RG40 : envois non envoyés (les envois annulés ont leur propre statut)."""
    return [_element(e.session, nom_envoi(e), e.motif_non_envoi or 'Envoi non parti', 'documents')
            for e in _envois(sessions).filter(statut=Envoi.Statut.NON_ENVOYE)]


def documents_manquants(sessions):
    """RG41 : envois programmés qui attendent leur document."""
    return [_element(e.session, nom_envoi(e), f'Envoi prévu le {_date(e.date_envoi)}', 'documents')
            for e in _envois(sessions).filter(statut=Envoi.Statut.PROGRAMME, attente=Envoi.Attente.DOCUMENT)]


def envois_en_retard(sessions, aujourd_hui):
    """RG42 : envois programmés qui ont leur document (rien n'est attendu), date conseillée dépassée ou reportés au
    lendemain. Ceux qui attendent leur document sont déjà dans « Documents manquants » (RG38)."""
    retard = [e for e in _envois(sessions).filter(statut=Envoi.Statut.PROGRAMME, attente='')
              if e.reporte_lendemain or (e.date_conseillee and e.date_conseillee < aujourd_hui)]
    return [_element(e.session, nom_envoi(e), f'Date conseillée : {_date(e.date_conseillee)}' if e.date_conseillee
                     else 'Date conseillée dépassée', 'documents') for e in retard]


def signatures_en_attente(sessions):
    """RG43 : demandes de signature Yousign pas encore signées (suivies dans l'onglet Documents)."""
    demandes = DemandeSignature.objects.filter(session__in=sessions, statut__in=SIGNATURES_EN_ATTENTE).select_related(
        'session__formation')
    return [_element(d.session, d.nom_document, d.destinataire, 'documents') for d in demandes]


def emargements_a_cloturer(sessions, maintenant):
    """RG44 : feuilles ouvertes et pas clôturées d'une demi-journée terminée (date et heure de fin dépassées)."""
    feuilles = FeuilleEmargement.objects.filter(session__in=sessions, ouverte_le__isnull=False,
                                                cloturee_le__isnull=True).select_related('session__formation')
    return [_element(f.session, f'Émargement du {_date(f.date)}', PERIODES_FEUILLE[f.periode], 'emargement')
            for f in feuilles if datetime.combine(f.date, f.heure_fin) < maintenant]


def sessions_peu_remplies(sessions, aujourd_hui):
    """RG45 : sessions qui commencent dans les 30 prochains jours, avec moins de 50 % des places prises."""
    proches = (sessions.filter(date_debut__gte=aujourd_hui, date_debut__lte=aujourd_hui + timedelta(days=JOURS_SESSIONS_PROCHES),
                               nombre_places__gt=0)
               .annotate(inscrits=Count('apprenants', distinct=True)).select_related('formation'))
    return [_element(s, s.formation.intitule, f'{s.inscrits} inscrit{"s" if s.inscrits > 1 else ""} sur {s.nombre_places} places',
                     'apercu') for s in proches if s.inscrits * 100 < SEUIL_REMPLISSAGE * s.nombre_places]


class ActionsATraiterService:
    def actions(self, utilisateur, maintenant=None):
        """{total, categories: [{code, nombre, elements: [{session: {id, intitule, date_debut, date_fin}, nom, detail,
        onglet, lien}]}]} : les 6 catégories dans l'ordre d'urgence (une catégorie vide a 0 élément)."""
        maintenant = timezone.localtime(maintenant or heure_actuelle()).replace(tzinfo=None)  # heure de Paris
        aujourd_hui = maintenant.date()
        sessions = (Session.objects.filter(formation__in=formations_visibles(utilisateur))
                    .exclude(statut=Session.Statut.ANNULEE))
        categories = [
            ('envois-echec', envois_en_echec(sessions)),
            ('documents-manquants', documents_manquants(sessions)),
            ('envoi-retard', envois_en_retard(sessions, aujourd_hui)),
            ('signatures-attente', signatures_en_attente(sessions)),
            ('emargement-cloturer', emargements_a_cloturer(sessions, maintenant)),
            ('sessions-peu-remplies', sessions_peu_remplies(sessions, aujourd_hui)),
        ]
        return {'total': sum(len(elements) for _, elements in categories),
                'categories': [{'code': code, 'nombre': len(elements), 'elements': elements} for code, elements in categories]}


actions_a_traiter_service = ActionsATraiterService()
