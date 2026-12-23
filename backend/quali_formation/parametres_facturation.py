"""SCRUM-299 « Paramètres de facturation » : rubrique Facturation de la page Paramètres (couche service). Identité
légale, banque, TVA, affichage des montants et valeurs par défaut des factures. Réservé au gestionnaire du centre
(403 RESERVE_GESTIONNAIRE pour les autres comptes), comme les e-mails (SCRUM-206). L'IBAN et le BIC ne sont jamais
journalisés : ni les messages d'erreur ni les exceptions ne reprennent leur valeur (RG8)."""

import re
from decimal import Decimal, InvalidOperation

from quali_formation.models import Organisme, Utilisateur
from quali_formation.services import DonneesInvalides, ErreurMetier, _erreur_champ

PENALITES_PAR_DEFAUT = '3 fois le taux d’intérêt légal'
# Texte repris par la variable de document prix_taux_tva (documents_session.py)
REGIME_EXONERE = 'Exonéré de TVA (art. 261-4-4° a du CGI)'
REGIME_TVA_20 = 'TVA 20 %'

TEXTES = ('forme_juridique', 'capital_social', 'rcs', 'tva_intracommunautaire', 'iban', 'bic', 'affichage_montants',
          'delai_paiement', 'penalites_retard')
CHOIX = {'forme_juridique': Organisme.FormeJuridique, 'affichage_montants': Organisme.AffichageMontants,
         'delai_paiement': Organisme.DelaiPaiement}
INDEMNITE_MAX = Decimal('999999.99')  # DecimalField(8, 2)


def _longueur(champ):
    return Organisme._meta.get_field(champ).max_length


def _texte(donnees, champ):
    valeur = donnees.get(champ) if isinstance(donnees, dict) else None
    return valeur.strip() if isinstance(valeur, str) else ''


def _compact(valeur):
    """IBAN, BIC et TVA intracommunautaire : sans espaces et en majuscules."""
    return re.sub(r'\s', '', valeur).upper()


def iban_valide(iban):
    """Format (2 lettres, 2 chiffres, 10 à 30 caractères) et clé : les 4 premiers caractères passent à la fin, chaque
    lettre devient un nombre (A = 10 … Z = 35), le tout modulo 97 doit valoir 1."""
    if not re.fullmatch(r'[A-Z]{2}\d{2}[A-Z0-9]{10,30}', iban):
        return False
    chiffres = ''.join(str(int(c, 36)) for c in iban[4:] + iban[:4])
    return int(chiffres) % 97 == 1


def _indemnite(valeur):
    """Montant ≥ 0 (nombre ou texte « 40 », « 40,50 ») arrondi au centime ; None s'il n'est pas valable."""
    if isinstance(valeur, bool):
        return None
    try:
        montant = Decimal(str(valeur).strip().replace(',', '.').replace(' ', ''))
    except InvalidOperation:
        return None
    if not montant.is_finite() or montant < 0 or montant > INDEMNITE_MAX:
        return None
    return montant.quantize(Decimal('0.01'))


def _montant(montant):
    """40.00 -> « 40 », 40.50 -> « 40.50 »."""
    texte = f'{montant:.2f}'
    return texte.removesuffix('.00')


def _erreurs(valeurs, indemnite):
    """Mêmes contrôles et mêmes messages que le prototype ; un message par champ."""
    erreurs = []
    if not valeurs['rcs']:
        erreurs.append(_erreur_champ('rcs', 'CHAMP_REQUIS', 'Indiquez le RCS.'))
    if not valeurs['iban']:
        erreurs.append(_erreur_champ('iban', 'CHAMP_REQUIS', 'Indiquez l’IBAN.'))
    elif not iban_valide(valeurs['iban']):
        erreurs.append(_erreur_champ('iban', 'IBAN_INVALIDE', 'IBAN invalide : vérifiez les chiffres.'))
    if not valeurs['bic']:
        erreurs.append(_erreur_champ('bic', 'CHAMP_REQUIS', 'Indiquez le BIC.'))
    elif not re.fullmatch(r'[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?', valeurs['bic']):
        erreurs.append(_erreur_champ('bic', 'BIC_INVALIDE', 'Le BIC a 8 ou 11 caractères.'))
    if valeurs['tva_intracommunautaire'] and not re.fullmatch(r'FR[0-9A-Z]{2}\d{9}', valeurs['tva_intracommunautaire']):
        erreurs.append(_erreur_champ('tva_intracommunautaire', 'TVA_INVALIDE',
                                     'Format attendu : FR + 2 caractères + 9 chiffres.'))
    for champ in ('capital_social', 'rcs', 'penalites_retard'):
        if len(valeurs[champ]) > _longueur(champ):
            erreurs.append(_erreur_champ(champ, 'TROP_LONG', f'{_longueur(champ)} caractères maximum'))
    for champ, choix in CHOIX.items():
        if valeurs[champ] not in choix.values and not (champ == 'forme_juridique' and valeurs[champ] == ''):
            erreurs.append(_erreur_champ(champ, 'CHOIX_INVALIDE', 'Choisissez une valeur de la liste.'))
    if indemnite is None:
        erreurs.append(_erreur_champ('indemnite_recouvrement', 'MONTANT_INVALIDE', 'Indiquez un montant positif ou nul.'))
    return erreurs


def facturation_complete(organisme):
    """IBAN, BIC et RCS remplis : la facture peut partir (SCRUM-290, RG7)."""
    return bool(organisme and organisme.iban and organisme.bic and organisme.rcs)


class ParametresFacturationService:
    @staticmethod
    def _centre(utilisateur):
        """Centre du compte connecté, s'il en est le gestionnaire ; 403 RESERVE_GESTIONNAIRE sinon (RG8)."""
        if utilisateur.role != Utilisateur.Role.GESTIONNAIRE or utilisateur.organisme is None:
            raise ErreurMetier('RESERVE_GESTIONNAIRE', 'Seul le gestionnaire du centre peut modifier ces paramètres.', 403)
        return utilisateur.organisme

    @staticmethod
    def donnees(organisme):
        """Tous les paramètres, plus complet et siren (9 premiers chiffres du SIRET, lecture seule). Pénalités vides :
        la valeur par défaut."""
        return {'forme_juridique': organisme.forme_juridique, 'capital_social': organisme.capital_social,
                'rcs': organisme.rcs, 'tva_intracommunautaire': organisme.tva_intracommunautaire,
                'iban': organisme.iban, 'bic': organisme.bic, 'exonere_tva': organisme.exonere_tva,
                'affichage_montants': organisme.affichage_montants, 'delai_paiement': organisme.delai_paiement,
                'indemnite_recouvrement': _montant(organisme.indemnite_recouvrement),
                'penalites_retard': organisme.penalites_retard or PENALITES_PAR_DEFAUT,
                'regime_tva': organisme.regime_tva, 'complet': facturation_complete(organisme),
                'siren': organisme.siret[:9]}

    @staticmethod
    def etat(utilisateur):
        """GET /organisme/facturation/etat/ : {complet}, pour tout compte du centre ; aucune valeur n'est donnée."""
        return {'complet': facturation_complete(utilisateur.organisme)}

    def lire(self, utilisateur):
        """GET /organisme/facturation/ : paramètres du centre."""
        return self.donnees(self._centre(utilisateur))

    def enregistrer(self, utilisateur, donnees):
        """PUT /organisme/facturation/ : 400 (liste « erreurs ») si une information est invalide, rien n'est enregistré.
        regime_tva est calculé depuis exonere_tva."""
        organisme = self._centre(utilisateur)
        valeurs = {champ: _texte(donnees, champ) for champ in TEXTES}
        for champ in ('iban', 'bic', 'tva_intracommunautaire'):
            valeurs[champ] = _compact(valeurs[champ])
        valeurs['penalites_retard'] = valeurs['penalites_retard'] or PENALITES_PAR_DEFAUT
        indemnite = _indemnite(donnees.get('indemnite_recouvrement') if isinstance(donnees, dict) else None)
        erreurs = _erreurs(valeurs, indemnite)
        if erreurs:
            raise DonneesInvalides(erreurs)
        exonere = donnees.get('exonere_tva', True) is not False
        valeurs.update(indemnite_recouvrement=indemnite, exonere_tva=exonere,
                       regime_tva=REGIME_EXONERE if exonere else REGIME_TVA_20)
        for champ, valeur in valeurs.items():
            setattr(organisme, champ, valeur)
        organisme.save(update_fields=list(valeurs))
        return self.donnees(organisme)


parametres_facturation_service = ParametresFacturationService()
