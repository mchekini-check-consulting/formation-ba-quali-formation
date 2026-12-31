"""SCRUM-206 « Paramétrer l'adresse e-mail du centre et le texte des e-mails » : bloc « E-mails » de la page
Paramètres (couche service). Réservé au gestionnaire du centre (403 RESERVE_GESTIONNAIRE pour les autres comptes) ;
chaque centre ne lit et n'écrit que ses propres paramètres (critère 7). L'envoi lui-même est la SCRUM-175."""

from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from quali_formation.models import (
    OBJET_EMAIL_STANDARD,
    TEXTE_EMAIL_STANDARD,
    Organisme,
    Utilisateur,
)
from quali_formation.services import DonneesInvalides, ErreurMetier, _erreur_champ
from quali_formation.verification_email import probleme_domaine

# Étiquettes insérées dans le texte d'un clic, dans l'ordre de l'US
ETIQUETTES = ('[Prénom]', '[Documents]', '[Formation]', '[Début]', '[Fin]', '[Questionnaire]', '[Organisme]')
LONGUEUR_OBJET = Organisme._meta.get_field('objet_email').max_length


def texte_saisi(donnees, champ):
    """Valeur texte d'un champ du formulaire, sans espaces autour ; '' si absente ou si ce n'est pas du texte. Aussi
    utilisée par les paramètres de facturation (SCRUM-299)."""
    valeur = donnees.get(champ) if isinstance(donnees, dict) else None
    return valeur.strip() if isinstance(valeur, str) else ''


def centre_du_gestionnaire(utilisateur):
    """Centre du compte connecté, s'il en est le gestionnaire ; 403 RESERVE_GESTIONNAIRE sinon. Aussi utilisé par les
    paramètres de facturation (SCRUM-299)."""
    if utilisateur.role != Utilisateur.Role.GESTIONNAIRE or utilisateur.organisme is None:
        raise ErreurMetier('RESERVE_GESTIONNAIRE', 'Seul le gestionnaire du centre peut modifier ces paramètres.', 403)
    return utilisateur.organisme


def _erreur_email(email):
    """Adresse obligatoire, au format e-mail (critère 2), d'un domaine qui existe et reçoit des e-mails (SCRUM-200
    critère 7, même vérification que les fiches) ; None si elle est bonne."""
    if not email:
        return _erreur_champ('email_envoi', 'EMAIL_REQUIS', 'L’adresse e-mail du centre est obligatoire.')
    try:
        validate_email(email)
    except ValidationError:
        return _erreur_champ('email_envoi', 'EMAIL_INVALIDE',
                             'L’adresse e-mail n’est pas au bon format (ex. contact@organisme.fr).')
    probleme = probleme_domaine(email)
    return _erreur_champ('email_envoi', 'DOMAINE_INEXISTANT', probleme) if probleme else None


def _erreurs(valeurs):
    """Adresse du centre vérifiée (_erreur_email) ; objet et texte obligatoires, objet 255 caractères au plus."""
    erreur_email = _erreur_email(valeurs['email_envoi'])
    erreurs = [erreur_email] if erreur_email else []
    if not valeurs['objet_email']:
        erreurs.append(_erreur_champ('objet_email', 'CHAMP_REQUIS', 'L’objet est obligatoire.'))
    elif len(valeurs['objet_email']) > LONGUEUR_OBJET:
        erreurs.append(_erreur_champ('objet_email', 'TROP_LONG', f'{LONGUEUR_OBJET} caractères maximum'))
    if not valeurs['texte_email']:
        erreurs.append(_erreur_champ('texte_email', 'CHAMP_REQUIS', 'Le texte de l’e-mail est obligatoire.'))
    return erreurs


class ParametresEmailsService:
    @staticmethod
    def donnees(organisme):
        """{email_envoi, objet_email, texte_email, standard: {objet_email, texte_email}, etiquettes} : le texte standard sert
        au bouton « Rétablir le texte d'origine »."""
        return {'email_envoi': organisme.email_envoi, 'objet_email': organisme.objet_email,
                'texte_email': organisme.texte_email,
                'standard': {'objet_email': OBJET_EMAIL_STANDARD, 'texte_email': TEXTE_EMAIL_STANDARD},
                'etiquettes': list(ETIQUETTES)}

    @staticmethod
    def etat(utilisateur):
        """GET /organisme/emails/etat/ (critère 6) : {adresse_renseignee, gestionnaire}, pour tout compte du centre ; ni
        l'adresse ni le texte ne sont donnés. L'onglet Documents affiche un message tant que l'adresse est vide."""
        organisme = utilisateur.organisme
        return {'adresse_renseignee': bool(organisme and organisme.email_envoi),
                'gestionnaire': utilisateur.role == Utilisateur.Role.GESTIONNAIRE}

    def lire(self, utilisateur):
        """GET /organisme/emails/ : paramètres du centre (critère 1 : adresse vide, objet et texte standard au départ)."""
        return self.donnees(centre_du_gestionnaire(utilisateur))

    def enregistrer(self, utilisateur, donnees):
        """PUT /organisme/emails/ {email_envoi, objet_email, texte_email} : 400 (liste « erreurs ») si une information est
        invalide, rien n'est enregistré (critère 2)."""
        organisme = centre_du_gestionnaire(utilisateur)
        valeurs = {champ: texte_saisi(donnees, champ) for champ in ('email_envoi', 'objet_email', 'texte_email')}
        erreurs = _erreurs(valeurs)
        if erreurs:
            raise DonneesInvalides(erreurs)
        for champ, valeur in valeurs.items():
            setattr(organisme, champ, valeur)
        organisme.save(update_fields=list(valeurs))
        return self.donnees(organisme)


parametres_emails_service = ParametresEmailsService()
