"""SCRUM-301 « Facturer l'OPCO directement (subrogation) et le reste à charge » (couche service). En subrogation, l'OPCO
paie l'organisme à la place de l'entreprise : la facture est adressée à l'OPCO « pour le compte de » l'entreprise, avec
la part qu'il prend en charge pour chaque salarié. S'il reste un montant à payer pour au moins un salarié, une 2e facture
(reste à charge) est adressée à l'entreprise ; les deux factures sont liées. Les coordonnées de chaque OPCO sont gardées
pour le centre et pré-remplies la fois suivante."""

import re

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction

from quali_formation.documents_session import montant_fr
from quali_formation.facturation import (
    ZERO,
    CreationFacture,
    _decimal,
    _texte_saisi,
    prix_par_apprenant,
)
from quali_formation.models import CoordonneesOpco, Facture

OPCO = 'OPCO'
COORDONNEES_OPCO = 'Complétez les coordonnées de l’OPCO.'
CHAMPS_OPCO = ('raison_sociale', 'adresse', 'siret', 'email')


def coordonnees_opco(organisme, opco):
    """{raison_sociale, adresse, siret, email} gardés pour cet OPCO ; sinon le nom de l'OPCO et le reste vide."""
    gardees = CoordonneesOpco.objects.filter(organisme=organisme, opco=opco).first() if opco else None
    if gardees is None:
        return {'raison_sociale': opco or '', 'adresse': '', 'siret': '', 'email': ''}
    return {champ: getattr(gardees, champ) for champ in CHAMPS_OPCO}


def email_opco(facture):
    """E-mail de facturation de l'OPCO d'une facture en subrogation (coordonnées gardées) ; '' sinon."""
    return coordonnees_opco(facture.organisme, facture.financeur)['email'].strip() if facture.subrogation else ''


class CreationSubrogation(CreationFacture):
    """Création quand l'OPCO paie directement : contrôles en plus (financeur, coordonnées de l'OPCO, montant pris en
    charge par salarié), puis une facture à l'OPCO et, s'il y a un reste à charge, une facture liée à l'entreprise."""

    def _coordonnees(self):
        brutes = self.donnees.get('opco') if isinstance(self.donnees.get('opco'), dict) else {}
        self.opco = {champ: _texte_saisi(brutes, champ) for champ in CHAMPS_OPCO}
        self.opco['siret'] = re.sub(r'\s', '', self.opco['siret'])
        for champ in ('raison_sociale', 'adresse', 'siret'):
            if not self.opco[champ]:
                self.erreur(f'opco.{champ}', 'COORDONNEES_OPCO', COORDONNEES_OPCO)
        if self.opco['siret'] and not re.fullmatch(r'\d{14}', self.opco['siret']):
            self.erreur('opco.siret', 'SIRET_INVALIDE', 'Le SIRET de l’OPCO a 14 chiffres.')
        if self.opco['email']:
            try:
                validate_email(self.opco['email'])
            except ValidationError:
                self.erreur('opco.email', 'EMAIL_INVALIDE', 'L’adresse e-mail de l’OPCO n’est pas au bon format.')

    def _prises_en_charge(self):
        """Montant pris en charge par salarié : entre 0 et le montant du salarié (le montant par défaut)."""
        brutes = {b.get('apprenant'): b for b in self.donnees.get('lignes') or [] if isinstance(b, dict)}
        self.parts = {}
        for ligne in self.lignes:
            montant, brute = ligne['montant'], brutes.get(ligne['apprenant'].pk, {})
            if montant is None:
                continue
            saisie = brute.get('montant_pris_en_charge')
            part = montant if saisie in (None, '') else _decimal(saisie)
            if part is None or part > montant:
                self.erreur(f"lignes.{ligne['apprenant'].pk}.montant_pris_en_charge", 'PRISE_EN_CHARGE_TROP_ELEVEE',
                            f'Le montant pris en charge ne peut pas dépasser {montant_fr(montant)}.')
                continue
            self.parts[ligne['apprenant'].pk] = part

    def _controler(self):
        super()._controler()
        if self.apprenant is not None:
            self.erreur('qui_paie', 'SUBROGATION_PARTICULIER', 'Seule la facture d’une entreprise peut être payée par l’OPCO.')
        if self.entreprise is not None and not self.financeur:
            self.erreur('financeur', 'FINANCEUR_REQUIS', 'Choisissez l’OPCO qui paie la formation.')
        self._coordonnees()
        self._prises_en_charge()

    @transaction.atomic
    def enregistrer(self):
        """Facture à l'OPCO (parts prises en charge) et, s'il reste un montant à payer, facture liée à l'entreprise."""
        _, nom, adresse, siren = self._figer_client()  # enregistre aussi l'OPCO dans la fiche de l'entreprise
        CoordonneesOpco.objects.update_or_create(organisme=self.organisme, opco=self.financeur, defaults=self.opco)
        commun = self._valeurs_communes()
        prix_calcule = prix_par_apprenant(self.session, self.organisme)
        parts = [(ligne, self.parts[ligne['apprenant'].pk]) for ligne in self.lignes]
        opco = Facture.objects.create(
            organisme=self.organisme, session=self.session, cree_par=self.utilisateur, type_client=Facture.TypeClient.OPCO,
            client_nom=self.opco['raison_sociale'], client_adresse=self.opco['adresse'][:500],
            client_siren=self.opco['siret'][:9], subrogation=True, pour_le_compte_de=self.entreprise, **commun,
            **self._totaux(part for _, part in parts))
        for ligne, part in parts:
            self._ajouter_ligne(opco, ligne, prix_calcule, part=part)
        restes = [(ligne, ligne['montant'] - part) for ligne, part in parts if ligne['montant'] - part > ZERO]
        if not restes:
            return [opco]
        reste = Facture.objects.create(
            organisme=self.organisme, session=self.session, cree_par=self.utilisateur,
            type_client=Facture.TypeClient.ENTREPRISE, entreprise=self.entreprise, client_nom=nom,
            client_adresse=adresse[:500], client_siren=siren, reste_a_charge=True, facture_liee=opco, **commun,
            **self._totaux(montant for _, montant in restes))
        for ligne, montant in restes:
            self._ajouter_ligne(reste, {**ligne, 'dossier': ''}, prix_calcule, part=montant)
        Facture.objects.filter(pk=opco.pk).update(facture_liee=reste)
        return [opco, reste]


def les_deux(facture):
    """La facture et sa facture liée (SCRUM-301), dans l'ordre : part de l'OPCO, puis reste à charge."""
    liee = facture.facture_liee
    factures = [facture] + ([liee] if liee is not None else [])
    return sorted(factures, key=lambda f: (not f.subrogation, f.pk))


def valeurs_subrogation(facture):
    """Brouillon lié (SCRUM-301), pour la fenêtre en mode modification : l'entreprise, « L'OPCO directement »,
    les coordonnées de l'OPCO, et par salarié le montant complet et la part prise en charge."""
    opco, *reste = les_deux(facture)
    lignes = {ligne.apprenant_id: ligne for ligne in opco.lignes.order_by('id')} if opco.subrogation else {}
    restes = {ligne.apprenant_id: ligne for f in reste for ligne in f.lignes.order_by('id')}
    salaries = []
    for apprenant_id in list(lignes) + [a for a in restes if a not in lignes]:
        part, du_reste = lignes.get(apprenant_id), restes.get(apprenant_id)
        modele = part or du_reste
        total = (part.montant_total_ht or part.montant_ht) if part else du_reste.montant_ht
        salaries.append({'apprenant': apprenant_id, 'heures_realisees': str(modele.heures_realisees),
                         'numero_dossier_opco': part.numero_dossier_opco if part else '', 'montant_ht': str(total),
                         'montant_pris_en_charge': str(part.montant_ht if part else ZERO)})
    email = email_opco(opco) if opco.subrogation else ''
    return {'qui_paie': OPCO, 'client': {'type': Facture.TypeClient.ENTREPRISE, 'id': opco.pour_le_compte_de_id},
            'opco': {'raison_sociale': opco.client_nom, 'adresse': opco.client_adresse,
                     'siret': coordonnees_opco(opco.organisme, opco.financeur)['siret'], 'email': email},
            'lignes': salaries}
