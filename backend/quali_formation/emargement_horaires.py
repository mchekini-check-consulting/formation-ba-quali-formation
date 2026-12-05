"""SCRUM-267 (E12), RG-E50 « Modifier horaires et lieu » d'une demi-journée : heure de début et de fin, lieu (« En
salle », « À distance » ou « En salle ou à distance »), salle et adresse et/ou lien de la classe virtuelle. Seulement
sur une feuille à venir ou à lancer, pour cette demi-journée seulement ; le Planning de la session lit les mêmes
feuilles. Changement tracé (qui, quand) ; e-mail aux apprenants de la feuille et à son formateur si la case est cochée
(décision BA du 05/12/2026). Les nouveaux horaires servent au lancement, au retard et au rappel (lus sur la feuille).
Journaux : jamais de nom, d'adresse, de salle ni de lien."""

from datetime import datetime

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.mail import EmailMessage
from django.core.validators import URLValidator
from django.db import transaction

from quali_formation.documents_session import date_fr, heure_fr
from quali_formation.emargement import (
    CHAMPS_HORAIRES_LIEU,
    apprenants_de,
    lieu_affiche,
    organisme_de,
)
from quali_formation.emargement_feuille import (
    CHAMP_ORGANISME,
    ModificationFeuilleService,
    _refus,
)
from quali_formation.logging.log_metier import log_metier
from quali_formation.models import ModificationEmargement, Session

Modalite = Session.Modalite
MESSAGE = 'Horaires ou lieu modifiés pour cette demi-journée.'
TAILLE_SALLE = 255
TAILLE_LIEN = 500
_LIEN = URLValidator(schemes=('http', 'https'))


def _heure(valeur, quoi):
    try:
        return datetime.strptime(str(valeur or '').strip(), '%H:%M').time()
    except ValueError:
        raise _refus('HEURE_INVALIDE', f'Indiquez l’heure de {quoi} (ex. 09:00).') from None


def valeurs_saisies(donnees):
    """Les horaires et le lieu demandés, contrôlés (RG-E50) : fin après le début ; salle obligatoire en salle ; lien
    obligatoire à distance ; les deux pour « En salle ou à distance »."""
    debut, fin = _heure(donnees.get('heure_debut'), 'début'), _heure(donnees.get('heure_fin'), 'fin')
    if fin <= debut:
        raise _refus('FIN_AVANT_DEBUT', 'L’heure de fin doit être après l’heure de début.')
    modalite = donnees.get('modalite')
    if modalite not in Modalite.values:
        raise _refus('LIEU_INVALIDE', 'Choisissez : en salle, à distance, ou en salle ou à distance.')
    en_salle, a_distance = modalite != Modalite.DISTANCIEL, modalite != Modalite.PRESENTIEL
    salle = str(donnees.get('salle') or '').strip()[:TAILLE_SALLE] if en_salle else ''
    lien = str(donnees.get('lien_classe_virtuelle') or '').strip() if a_distance else ''
    if en_salle and not salle:
        raise _refus('SALLE_OBLIGATOIRE', 'Indiquez la salle et l’adresse.')
    if a_distance and not lien:
        raise _refus('LIEN_OBLIGATOIRE', 'Indiquez le lien de la classe virtuelle.')
    if lien:
        try:
            _LIEN(lien)
        except ValidationError:
            raise _refus('LIEN_INVALIDE', 'Le lien de la classe virtuelle doit commencer par https://') from None
        if len(lien) > TAILLE_LIEN:
            raise _refus('LIEN_INVALIDE', 'Le lien de la classe virtuelle est trop long.')
    return {'heure_debut': debut, 'heure_fin': fin, 'modalite': modalite, 'lieu': salle, 'lien_classe_virtuelle': lien}


def resume(feuille):
    """« 9h00 – 12h30 · En salle · Lyon, salle A » : la trace et l'e-mail."""
    return f'{heure_fr(feuille.heure_debut)} – {heure_fr(feuille.heure_fin)} · {lieu_affiche(feuille)}'


def _texte_email(feuille, personne):
    session = feuille.session
    lien = (f'\nLien de la classe virtuelle : {feuille.lien_classe_virtuelle}'
            if feuille.modalite != Modalite.PRESENTIEL else '')
    return (f'Bonjour {personne.prenom},\n\nLes horaires ou le lieu de la formation « {session.formation.intitule} » '
            f'changent pour la demi-journée du {date_fr(feuille.date)} ({feuille.get_periode_display().lower()}) :\n\n'
            f'Horaires : {heure_fr(feuille.heure_debut)} – {heure_fr(feuille.heure_fin)}\n'
            f'Lieu : {lieu_affiche(feuille)}{lien}\n\n{organisme_de(session).raison_sociale}')


def prevenir(feuille):
    """Un e-mail à chaque apprenant de la feuille et à son formateur (adresse du centre, SCRUM-206) ; (envoyés, non
    envoyés) : sans adresse, sans adresse d'envoi du centre ou serveur d'e-mails absent."""
    organisme = organisme_de(feuille.session)
    personnes = [*apprenants_de(feuille), *([feuille.formateur] if feuille.formateur else [])]
    actif = bool(organisme.email_envoi and settings.ENVOI_EMAILS_ACTIF)
    envoyes = 0
    for personne in personnes:
        if not (actif and personne.email):
            continue
        email = EmailMessage(f'Changement d’horaires ou de lieu · {feuille.session.formation.intitule}',
                             _texte_email(feuille, personne), from_email=organisme.email_envoi, to=[personne.email],
                             reply_to=[organisme.email_envoi])
        try:
            email.send()
        except OSError:
            continue
        envoyes += 1
    return envoyes, len(personnes) - envoyes


def _message(envoyes, non_envoyes):
    morceaux = []
    if envoyes:
        morceaux.append(f'{envoyes} e-mail{"s" if envoyes > 1 else ""} envoyé{"s" if envoyes > 1 else ""}')
    if non_envoyes:
        morceaux.append(f'{non_envoyes} non envoyé{"s" if non_envoyes > 1 else ""} (adresse manquante ou envoi '
                        f'impossible)')
    return f'{MESSAGE} {", ".join(morceaux)}.' if morceaux else MESSAGE


class HorairesFeuilleService(ModificationFeuilleService):
    @log_metier("service", champs=[CHAMP_ORGANISME, "session_id", "feuille_id"],
                message="Horaires ou lieu modifiés pour une demi-journée")
    @transaction.atomic
    def modifier(self, utilisateur, session_id, feuille_id, donnees):
        """{heure_debut, heure_fin (HH:MM), modalite, salle, lien_classe_virtuelle, prevenir (oui par défaut)}."""
        _, feuille = self._contexte(utilisateur, session_id, feuille_id, 'horaires')
        donnees = donnees if isinstance(donnees, dict) else {}
        valeurs = valeurs_saisies(donnees)
        if all(getattr(feuille, champ) == valeurs[champ] for champ in CHAMPS_HORAIRES_LIEU):
            raise _refus('RIEN_CHANGE', 'Ce sont déjà les horaires et le lieu de cette demi-journée.', 409)
        for champ, valeur in valeurs.items():
            setattr(feuille, champ, valeur)
        feuille.horaires_modifies = True
        feuille.save(update_fields=[*CHAMPS_HORAIRES_LIEU, 'horaires_modifies'])
        ModificationEmargement.objects.create(feuille=feuille, action=ModificationEmargement.Action.HORAIRES,
                                              par=utilisateur, precision=resume(feuille)[:255])
        envoyes, non_envoyes = prevenir(feuille) if donnees.get('prevenir', True) is not False else (0, 0)
        return {**self._resultat(feuille, _message(envoyes, non_envoyes)), 'emails_envoyes': envoyes}


horaires_feuille_service = HorairesFeuilleService()
