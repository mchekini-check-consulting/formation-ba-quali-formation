"""SCRUM-174 « Voir à qui un envoi est parti et ouvrir le document reçu » (couche service), en lecture seule.

Destinataires tels qu'ils ont été enregistrés avec l'envoi (un apprenant inscrit ensuite n'y est pas). Avant le départ :
« Programmé le … » ; parti : date, heure, adresse utilisée, documents exacts reçus (PDF figé au nom du destinataire,
fichier importé tel quel) et, pour un questionnaire, la date de réponse ou « En attente ». Envoi « Non envoyé » : chaque
destinataire est en échec avec la raison de l'envoi (décision BA, en attendant l'échec par destinataire de la
SCRUM-208). Seulement pour une session du centre du compte connecté (404 sinon).
"""

from django.utils import timezone

from quali_formation.envois import (
    PARIS,
    TYPES_MIME,
    document_introuvable,
    envoi_service,
)
from quali_formation.models import (
    DocumentEnvoye,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    ReponseQuestionnaire,
)
from quali_formation.services import session_service

Type = EnvoiElement.Type


def _heure_paris(moment):
    """{date, heure} d'un moment, heure de Paris (heure de référence des envois)."""
    if moment is None:
        return None
    local = timezone.localtime(moment, PARIS)
    return {'date': local.date().isoformat(), 'heure': local.strftime('%H:%M')}


def _etat(envoi):
    """PROGRAMME (pas encore parti), ENVOYE, ECHEC (envoi « Non envoyé », raison de l'envoi)."""
    if envoi.statut == Envoi.Statut.ENVOYE:
        return 'ENVOYE'
    if envoi.statut == Envoi.Statut.NON_ENVOYE:
        return 'ECHEC'
    return 'PROGRAMME'


class DestinatairesEnvoiService:

    @staticmethod
    def _envoi(utilisateur, session_id, envoi_id):
        session = session_service._session_du_centre(utilisateur, session_id)
        return envoi_service._envoi_de_la_session(session, envoi_id)

    def lister(self, utilisateur, session_id, envoi_id):
        """GET …/envois/<envoi>/destinataires/ : l'envoi (date, heure, statut, raison) et chaque destinataire, avec ce
        qu'il a reçu. `numero` d'un élément : sa place dans l'envoi, à partir de 1 (comme SCRUM-207)."""
        envoi = self._envoi(utilisateur, session_id, envoi_id)
        elements = list(envoi.elements.all())
        parti = envoi.statut == Envoi.Statut.ENVOYE
        recus = set(DocumentEnvoye.objects.filter(envoi=envoi).values_list('destinataire_id', 'element_id'))
        reponses = {(r.destinataire_id, r.element_id): r.date_reception
                    for r in ReponseQuestionnaire.objects.filter(envoi=envoi).only('destinataire_id', 'element_id',
                                                                                    'date_reception')}
        destinataires = []
        for d in envoi.destinataires.all():
            ligne = {'id': d.id, 'categorie': d.categorie, 'nom': d.nom, 'interlocuteur': d.interlocuteur,
                     'etat': _etat(envoi), 'email': d.email if parti else '',
                     'envoye': _heure_paris(d.date_envoi or envoi.date_envoi_reelle) if parti else None,
                     'documents': [], 'questionnaires': []}
            if parti:
                for numero, e in enumerate(elements, start=1):
                    if e.type == Type.QUESTIONNAIRE:
                        ligne['questionnaires'].append(
                            {'nom': e.nom, 'repondu': _heure_paris(reponses.get((d.id, e.id)))})
                    elif e.type == Type.FICHIER or (d.id, e.id) in recus:
                        ligne['documents'].append({'numero': numero, 'nom': e.nom, 'importe': e.type == Type.FICHIER})
            destinataires.append(ligne)
        return {'envoi': {'id': envoi.id, 'date': envoi.date_envoi.isoformat(),
                          'heure': envoi.heure_envoi.strftime('%H:%M'), 'statut': envoi.statut,
                          'motif_non_envoi': envoi.motif_non_envoi},
                'destinataires': destinataires}

    def document(self, utilisateur, session_id, envoi_id, destinataire_id, numero):
        """GET …/destinataires/<d>/documents/<n°> : (contenu, type MIME, nom) du fichier exact reçu par ce destinataire :
        PDF figé à son nom pour un document type, fichier importé tel quel. 404 DOCUMENT_INTROUVABLE si l'envoi n'est
        pas parti ou si ce destinataire n'a pas reçu ce document."""
        envoi = self._envoi(utilisateur, session_id, envoi_id)
        destinataire = EnvoiDestinataire.objects.filter(envoi=envoi, pk=destinataire_id).first()
        elements = list(envoi.elements.all())
        if envoi.statut != Envoi.Statut.ENVOYE or destinataire is None or not 1 <= numero <= len(elements):
            raise document_introuvable()
        element = elements[numero - 1]
        if element.type == Type.FICHIER:
            fichier = envoi_service._fichier_de_l_element(element)
            return bytes(fichier.contenu), TYPES_MIME.get(fichier.format, 'application/octet-stream'), fichier.nom
        recu = DocumentEnvoye.objects.filter(destinataire=destinataire, element=element).first()
        if recu is None:
            raise document_introuvable()
        return bytes(recu.fichier), 'application/pdf', recu.nom


destinataires_envoi_service = DestinatairesEnvoiService()
