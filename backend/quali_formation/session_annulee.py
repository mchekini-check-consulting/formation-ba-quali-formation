"""SCRUM-32 : une session annulée est en lecture seule.

Contrôle aux points d'entrée, avant la vue (aucune règle métier existante n'est modifiée) :
- fiche de la session (`sessions/<id>/...`) : toute demande qui modifie quelque chose (POST, PUT, PATCH, DELETE) est
  refusée (409 SESSION_ANNULEE) : apprenants, formateurs, envois (« Envoyer », « Renvoyer » après un échec, plan
  type...), documents, émargement ; la lecture reste possible ;
- écran du formateur ouvert avec son lien d'émargement (`emargement/formateur/<lien>/...`) : refusé, avec un message
  clair (l'émargement n'a plus lieu d'être).
"""

from django.http import JsonResponse

from quali_formation.models import Session
from quali_formation.services import ErreurMetier

LECTURE = frozenset({'GET', 'HEAD', 'OPTIONS'})
PREFIXE_FICHE = 'sessions/<int:pk>/'
PREFIXE_FORMATEUR = 'emargement/formateur/<str:lien>/'
MESSAGE_FICHE = 'Cette session est annulée : elle ne peut plus être modifiée.'
MESSAGE_FORMATEUR = 'Cette session a été annulée : l’émargement n’est plus disponible.'


def _refus(message):
    return JsonResponse({'code': 'SESSION_ANNULEE', 'detail': message}, status=409)


def _session_du_lien(lien):
    """Session du lien du formateur, ou None s'il est illisible (la vue répondra LIEN_INVALIDE)."""
    from quali_formation.emargement import (
        ouvrir_lien,  # import ici : lecture du lien seulement
    )
    try:
        return ouvrir_lien(lien)[0]
    except ErreurMetier:
        return None


class SessionAnnuleeMiddleware:
    """À placer après SessionMiddleware. Agit avant la vue (process_view) : une demande refusée n'atteint jamais
    les données."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    @staticmethod
    def process_view(request, view_func, view_args, view_kwargs):
        route = request.resolver_match.route if request.resolver_match else ''
        if route.startswith(PREFIXE_FICHE) and request.method not in LECTURE:
            if Session.objects.filter(pk=view_kwargs.get('pk'), statut=Session.Statut.ANNULEE).exists():
                return _refus(MESSAGE_FICHE)
        elif route.startswith(PREFIXE_FORMATEUR):
            session = _session_du_lien(view_kwargs.get('lien', ''))
            if session is not None and session.statut == Session.Statut.ANNULEE:
                return _refus(MESSAGE_FORMATEUR)
        return None
