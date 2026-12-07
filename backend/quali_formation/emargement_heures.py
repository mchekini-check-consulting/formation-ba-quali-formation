"""Émargement, lot E : SCRUM-274 (E10, RG-E32, RG-E33) : heures réellement suivies, seule source pour la variable
« Heures réellement suivies », l'état de présence et (plus tard) la facturation.

Par apprenant et par demi-journée (horaires de la demi-journée, y compris après « Modifier horaires et lieu ») :
- Présent (avant le début ou dans le seuil de retard) = toute la durée ;
- Retard = de l'arrivée (signature) à la fin ;
- Parti avant la fin = du début, ou de l'arrivée s'il était en retard, à l'heure de départ ;
- Absent (et plus tard Absence justifiée) = 0 ;
- Retiré de la feuille (RG-E44) = ni heures prévues ni heures suivies ;
- feuille non émargée (RG-E21) = 0 heure suivie, signalée ;
- feuille pas encore clôturée = heures prévues, heures suivies pas encore comptées.
Total de la session arrondi au quart d'heure inférieur.

RG-E33 : le certificat de réalisation et l'attestation de fin de formation ne se produisent qu'une fois toutes les
demi-journées clôturées ou non émargées."""

from django.utils import timezone

from quali_formation.emargement import (
    ABSENT,
    CLOTUREE,
    NON_EMARGEE,
    RETIRE,
    _moment,
    statut,
    statut_apprenant,
    synchroniser,
)
from quali_formation.models import SignatureApprenant, TypeModele

QUART = 15
DOCUMENTS_DE_FIN = (TypeModele.CERTIFICAT, TypeModele.ATTESTATION)
MESSAGE_PAS_CLOTUREES = 'Toutes les demi-journées doivent être clôturées avant de produire ce document.'


def _minutes(debut, fin):
    return max(0, int((fin - debut).total_seconds() // 60))


def format_heures(minutes):
    """« 13 h 45 » (minutes : un entier)."""
    return f'{minutes // 60} h {minutes % 60:02d}'


def heures_feuille(feuille, apprenant, signature=None, retire=None, a=None):
    """{statut, statut_libelle, prevues, suivies, depart_libelle} d'un apprenant pour une demi-journée, en minutes ;
    `suivies` : None tant que la feuille n'est ni clôturée ni non émargée."""
    if retire is None:
        retire = feuille.apprenants_retires.filter(pk=apprenant.pk).exists()
    if retire:
        return {'statut': RETIRE, 'statut_libelle': 'Retiré', 'prevues': 0, 'suivies': 0, 'depart_libelle': ''}
    debut, fin = _moment(feuille.date, feuille.heure_debut), _moment(feuille.date, feuille.heure_fin)
    duree = _minutes(debut, fin)
    etat = statut(feuille, a)
    if etat == NON_EMARGEE:
        return {'statut': NON_EMARGEE, 'statut_libelle': 'Non émargée', 'prevues': duree, 'suivies': 0,
                'depart_libelle': ''}
    s = statut_apprenant(feuille, signature, a=a)
    ligne = {'statut': s['statut'], 'statut_libelle': s['statut_libelle'], 'prevues': duree, 'suivies': None,
             'depart_libelle': s['depart_libelle']}
    if etat != CLOTUREE:
        return ligne
    if signature is None:
        return {**ligne, 'statut': ABSENT, 'statut_libelle': 'Absent', 'suivies': 0}
    arrivee = timezone.localtime(signature.signee_le) if signature.en_retard else debut
    depart = _moment(feuille.date, signature.depart) if signature.depart else fin
    return {**ligne, 'suivies': _minutes(max(arrivee, debut), min(depart, fin))}


def heures_de_la_session(session, apprenant, a=None):
    """{prevues, suivies, suivies_arrondies, non_emargees, feuilles} : la session entière pour un apprenant ; le total
    des heures suivies est arrondi au quart d'heure inférieur."""
    feuilles = list(session.feuilles_emargement.prefetch_related('apprenants_retires').order_by('date', '-periode', 'id'))
    signatures = {s.feuille_id: s for s in SignatureApprenant.objects.filter(apprenant=apprenant, feuille__in=feuilles)}
    detail = []
    for feuille in feuilles:
        retire = any(r.pk == apprenant.pk for r in feuille.apprenants_retires.all())
        detail.append((feuille, heures_feuille(feuille, apprenant, signatures.get(feuille.pk), retire, a)))
    prevues = sum(h['prevues'] for _, h in detail)
    suivies = sum(h['suivies'] or 0 for _, h in detail)
    return {'prevues': prevues, 'suivies': suivies, 'suivies_arrondies': suivies - suivies % QUART,
            'non_emargees': sum(1 for _, h in detail if h['statut'] == NON_EMARGEE), 'feuilles': detail}


def heures_suivies_texte(session, apprenant):
    """La variable « Heures réellement suivies » : le total arrondi, « 13 h 45 »."""
    return format_heures(heures_de_la_session(session, apprenant)['suivies_arrondies'])


def toutes_terminees(session, a=None):
    """RG-E33 : toutes les demi-journées de la session sont clôturées ou non émargées (tenues à jour d'abord)."""
    synchroniser(session)
    return all(statut(f, a) in (CLOTUREE, NON_EMARGEE) for f in session.feuilles_emargement.all())


def document_de_fin_bloque(type_modele, session):
    """Le message qui bloque le certificat ou l'attestation, ou None."""
    if str(type_modele).upper() in DOCUMENTS_DE_FIN and not toutes_terminees(session):
        return MESSAGE_PAS_CLOTUREES
    return None
