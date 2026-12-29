"""SCRUM-304 « Identité du centre, contacts et conditions de vente » : rubriques de la page Paramètres (couche
service). Une section à la fois ; mêmes règles qu'à la première connexion (SCRUM-221) pour l'identité ; le SIRET
identifie le centre et n'est jamais modifié. Réservé au gestionnaire du centre (403 RESERVE_GESTIONNAIRE). Les documents
lisent ces champs à leur génération : les nouveaux prennent les nouvelles valeurs, les documents déjà générés (contenu
et PDF figés) ne changent pas."""

from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from quali_formation.logging.log_metier import log_metier
from quali_formation.models import Organisme
from quali_formation.parametres_emails import centre_du_gestionnaire, texte_saisi
from quali_formation.services import DonneesInvalides, _erreur_champ, _erreurs_organisme

SECTIONS = {
    'identite': ('siret', 'raison_sociale', 'adresse', 'numero_declaration_activite', 'region_nda', 'ville_signature'),
    'contacts': ('representant_legal', 'fonction_representant', 'email_contact', 'telephone', 'referent_handicap',
                 'contact_stagiaires', 'contact_assistance_technique'),
    'conditions_vente': ('delai_annulation', 'montant_dedit', 'conditions_abandon', 'mediateur_consommation', 'ville_tribunal'),
}
# Champs utiles aux documents (barre de progression, points orange) ; le SIRET est toujours rempli
UTILES = {
    'identite': ('siret', 'raison_sociale', 'adresse', 'numero_declaration_activite', 'region_nda', 'ville_signature'),
    'contacts': ('representant_legal', 'fonction_representant', 'email_contact', 'telephone', 'referent_handicap',
                 'contact_stagiaires'),
    'conditions_vente': ('delai_annulation', 'mediateur_consommation', 'ville_tribunal'),
}


def _erreurs(section, valeurs):
    """Règles de la première connexion (obligatoires, longueurs, NDA de 11 chiffres) sur les champs de la section, puis
    celles des contacts : représentant légal obligatoire, e-mail de contact au bon format s'il est rempli."""
    erreurs = _erreurs_organisme(valeurs)
    if section != 'contacts':
        return erreurs
    en_erreur = {e['champ'] for e in erreurs}
    if not valeurs['representant_legal']:
        erreurs.append(_erreur_champ('representant_legal', 'CHAMP_REQUIS', 'Le nom du représentant légal est obligatoire'))
    if valeurs['email_contact'] and 'email_contact' not in en_erreur:
        try:
            validate_email(valeurs['email_contact'])
        except ValidationError:
            erreurs.append(_erreur_champ('email_contact', 'EMAIL_INVALIDE', 'Adresse e-mail invalide'))
    return erreurs


def etat(organisme):
    """{pourcentage, manquants: {identite, contacts, conditions_vente}} : champs utiles aux documents remplis (arrondi à
    l'entier) et, par section, le nombre de champs utiles vides."""
    manquants = {section: sum(1 for champ in champs if not getattr(organisme, champ)) for section, champs in UTILES.items()}
    total = sum(len(champs) for champs in UTILES.values())
    remplis = total - sum(manquants.values())
    return {'pourcentage': (200 * remplis + total) // (2 * total), 'manquants': manquants}


class ParametresOrganismeService:
    @staticmethod
    def donnees(organisme):
        donnees = {section: {champ: getattr(organisme, champ) for champ in champs} for section, champs in SECTIONS.items()}
        # SCRUM-307 (RG9) : « IA activée », en lecture seule (réglée par le support) : l'écran cache alors les boutons IA
        donnees['identite']['ia_active'] = organisme.ia_active
        return donnees | {'etat': etat(organisme)}

    @staticmethod
    def etat(utilisateur):
        """GET /organisme/parametres/etat/ : l'état seul, pour les tuiles de la page Paramètres."""
        return etat(centre_du_gestionnaire(utilisateur))

    def lire(self, utilisateur):
        """GET /organisme/parametres/ : identité, contacts, conditions de vente et état."""
        return self.donnees(centre_du_gestionnaire(utilisateur))

    @log_metier("service", champs=["utilisateur.id", "erreur.champs"])
    def enregistrer(self, utilisateur, donnees):
        """PUT /organisme/parametres/ {section, valeurs} : seuls les champs de la section sont modifiés, le SIRET jamais ;
        400 (liste « erreurs ») si une information est invalide, rien n'est enregistré. Log métier : noms des champs en
        erreur, jamais les valeurs saisies."""
        organisme = centre_du_gestionnaire(utilisateur)
        donnees = donnees if isinstance(donnees, dict) else {}
        section = donnees.get('section')
        if section not in SECTIONS:
            raise DonneesInvalides([_erreur_champ('section', 'SECTION_INVALIDE', 'Section inconnue : identite, contacts ou conditions_vente.')])
        champs = [champ for champ in SECTIONS[section] if champ != 'siret']
        valeurs = {champ: texte_saisi(donnees.get('valeurs'), champ) for champ in champs}
        if 'numero_declaration_activite' in valeurs:  # espaces ignorés, comme à la première connexion
            valeurs['numero_declaration_activite'] = valeurs['numero_declaration_activite'].replace(' ', '')
        erreurs = _erreurs(section, valeurs)
        if erreurs:
            raise DonneesInvalides(erreurs)
        Organisme.objects.filter(pk=organisme.pk).update(**valeurs)
        organisme.refresh_from_db()
        return self.donnees(organisme)


parametres_organisme_service = ParametresOrganismeService()
