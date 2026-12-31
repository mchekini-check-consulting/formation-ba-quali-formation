"""SCRUM-287 « Onglet Facturation » (couche service) : prix d'un apprenant, cartes « À facturer », « En attente de
paiement », « Encaissé » et liste des factures de la session. SCRUM-288 : fenêtre « Nouvelle facture » (préparation et
création). Les montants sont des Decimal arrondis au centime, renvoyés en texte (« 1050.00 ») ; l'écran les met en
forme."""

import re
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone

from quali_formation.emargement import organisme_de
from quali_formation.emargement_heures import heures_de_la_session, toutes_terminees
from quali_formation.models import (
    Apprenant,
    DocumentGenere,
    DossierOpco,
    Entreprise,
    Facture,
    LigneFacture,
    ModificationFacture,
    Organisme,
    StructureFranceTravail,
    TypeModele,
)
from quali_formation.parametres_facturation import facturation_complete
from quali_formation.services import (
    DonneesInvalides,
    ErreurMetier,
    _erreur_champ,
    session_service,
)

CENTIME = Decimal('0.01')
TAUX_TVA = Decimal('1.2')
ZERO = Decimal(0)


def _arrondi(montant):
    return montant.quantize(CENTIME, rounding=ROUND_HALF_UP)


def _texte(montant):
    return str(_arrondi(montant))


def _tarif(valeur):
    """« 1 200 », « 1 200,50 » -> Decimal ; vide ou pas un nombre -> 0."""
    texte = re.sub(r'[\s  €]', '', valeur if isinstance(valeur, str) else str(valeur or ''))
    try:
        tarif = Decimal(texte.replace(',', '.'))
    except InvalidOperation:
        return ZERO
    return tarif if tarif.is_finite() and tarif > 0 else ZERO


def nombre_de_jours(session):
    """Jours du planning (demi-journées des feuilles d'émargement), sinon du premier au dernier jour inclus."""
    jours = session.feuilles_emargement.values_list('date', flat=True).distinct().count()
    return jours or (session.date_fin - session.date_debut).days + 1


def prix_par_apprenant(session, organisme=None):
    """Prix HT d'un apprenant, d'après le bloc « Tarif et financement » de la formation : par apprenant, par jour
    (× jours de la session) ou par groupe (÷ apprenants de la session). Un tarif TTC d'un organisme non exonéré est
    ramené en HT (÷ 1,2). Arrondi au centime."""
    valeurs = session.formation.valeurs or {}
    prix = _tarif(valeurs.get('tarif'))
    unite = valeurs.get('unite')
    if unite == 'Par jour':
        prix *= nombre_de_jours(session)
    elif unite == 'Par groupe':
        prix /= max(session.apprenants.count(), 1)
    organisme = organisme or organisme_de(session)
    if valeurs.get('taxe') == 'TTC' and not organisme.exonere_tva:
        prix /= TAUX_TVA
    return _arrondi(prix)


def _montant_ttc(montant, **autres):
    """{montant_ttc, …} d'une carte de l'onglet."""
    return {'montant_ttc': _texte(montant), **autres}


def _paye(facture):
    return sum((p.montant for p in facture.paiements.all()), ZERO)


def _reste(facture):
    """Reste à payer TTC (jamais négatif)."""
    return max(facture.total_ttc - _paye(facture), ZERO)


def etat_facture(facture, aujourd_hui):
    """CREEE, PAYEE (tout est payé), PAYEE_PARTIE, EN_RETARD (échéance dépassée) ou ENVOYEE."""
    if facture.statut == Facture.Statut.CREEE:
        return 'CREEE'
    paye = _paye(facture)
    if paye >= facture.total_ttc:
        return 'PAYEE'
    if paye > 0:
        return 'PAYEE_PARTIE'
    if facture.date_echeance and facture.date_echeance < aujourd_hui:
        return 'EN_RETARD'
    return 'ENVOYEE'


# SCRUM-290 : ce qui empêche d'envoyer une facture (elle reste alors « Créée »)
BLOCAGE_PARAMETRES = 'PARAMETRES'  # paramètres de facturation incomplets (IBAN, BIC ou RCS, SCRUM-299)
BLOCAGE_EMARGEMENT = 'EMARGEMENT'  # émargement pas clôturé : le certificat de réalisation n'existe pas encore


def conditions_envoi(facture):
    """Blocages de l'envoi d'une facture ; liste vide si elle peut partir."""
    blocages = []
    if not facturation_complete(facture.organisme):
        blocages.append(BLOCAGE_PARAMETRES)
    if not toutes_terminees(facture.session):
        blocages.append(BLOCAGE_EMARGEMENT)
    return blocages


def resume_facture(facture, aujourd_hui):
    paiements = list(facture.paiements.all())
    return {'id': facture.pk, 'numero': facture.numero or None, 'type_client': facture.type_client,
            'client_nom': facture.client_nom,
            'salaries': [f'{ligne.apprenant.prenom} {ligne.apprenant.nom}' for ligne in facture.lignes.all()],
            'montant_ht': _texte(facture.total_ht), 'montant_ttc': _texte(facture.total_ttc),
            'reste_ttc': _texte(_reste(facture)),
            'etat': etat_facture(facture, aujourd_hui), 'date_envoi': facture.date_envoi,
            'date_echeance': facture.date_echeance,
            'date_dernier_paiement': max((p.date for p in paiements), default=None),
            'date_relance': facture.date_relance, **_liens(facture, aujourd_hui)}


def _liens(facture, aujourd_hui):
    """SCRUM-301 : subrogation (« pour » l'entreprise), reste à charge et facture liée, pour la liste."""
    liee = facture.facture_liee
    return {'subrogation': facture.subrogation, 'reste_a_charge': facture.reste_a_charge, 'mode_envoi': facture.mode_envoi,
            'pour_le_compte_de': facture.pour_le_compte_de.raison_sociale if facture.pour_le_compte_de_id else '',
            'facture_liee': {'id': liee.pk, 'numero': liee.numero or None, 'client_nom': liee.client_nom,
                             'etat': 'ANNULEE' if liee.statut == Facture.Statut.ANNULEE else etat_facture(liee, aujourd_hui)}
            if liee else None}


class FacturationService:
    def onglet(self, utilisateur, session_id):
        """GET /sessions/<id>/facturation/ : paramètres d'affichage, 3 cartes et factures non annulées (les plus
        récentes d'abord) ; 404 SESSION_INTROUVABLE si la session n'est pas au centre du compte."""
        session = session_service._session_du_centre(utilisateur, session_id)
        organisme = utilisateur.organisme
        aujourd_hui = timezone.localdate()
        factures = list(session.factures.exclude(statut=Facture.Statut.ANNULEE)
                        .select_related('pour_le_compte_de', 'facture_liee')
                        .prefetch_related('lignes__apprenant', 'paiements').order_by('-date_creation', '-id'))
        envoyees = [f for f in factures if f.statut == Facture.Statut.ENVOYEE]
        factures_ttc = sum((f.total_ttc for f in envoyees), ZERO)
        encaisse = sum((_paye(f) for f in factures), ZERO)
        en_retard = [f for f in envoyees if f.date_echeance and f.date_echeance < aujourd_hui]
        return {'affichage_montants': organisme.affichage_montants, 'exonere_tva': organisme.exonere_tva,
                'session_annulee': session.statut == session.Statut.ANNULEE,
                # SCRUM-290 : bandeau « L’émargement de la session n’est pas clôturé »
                'emargement_cloture': toutes_terminees(session),
                'a_facturer': self._a_facturer(session, organisme, factures),
                'en_attente': _montant_ttc(sum(map(_reste, envoyees), ZERO),
                                           montant_retard_ttc=_texte(sum(map(_reste, en_retard), ZERO))),
                'encaisse': _montant_ttc(encaisse,
                                         pourcentage=round(encaisse * 100 / factures_ttc) if factures_ttc else None),
                'factures': [resume_facture(f, aujourd_hui) for f in factures]}

    @staticmethod
    def _a_facturer(session, organisme, factures):
        """Apprenants de la session sans ligne dans une facture non annulée, au prix d'un apprenant."""
        factures_ids = {ligne.apprenant_id for f in factures for ligne in f.lignes.all()}
        nombre = sum(1 for a in session.apprenants.all() if a.pk not in factures_ids)
        montant_ht = prix_par_apprenant(session, organisme) * nombre
        montant_ttc = montant_ht if organisme.exonere_tva else montant_ht * TAUX_TVA
        return {'montant_ht': _texte(montant_ht), **_montant_ttc(montant_ttc), 'nombre_apprenants': nombre}


facturation_service = FacturationService()


# ---- SCRUM-288 : fenêtre « Nouvelle facture » ----

OPCOS = ('OPCO Atlas', 'OPCO Akto', 'OPCO EP', 'OPCO 2i', 'OPCO Constructys', 'OPCO Mobilités', 'OPCO Ocapiat',
         'OPCO Santé', 'OPCO Uniformation', 'OPCO Afdas', 'OPCO Commerce')
TVA = Decimal('0.2')
SESSION_ANNULEE = 'La session est annulée : on ne peut plus créer de facture.'
ADRESSE_OBLIGATOIRE = 'Indiquez l’adresse de l’apprenant : elle est obligatoire sur la facture.'
DOSSIER_OBLIGATOIRE = 'Complétez le n° de dossier OPCO.'


def _heures(minutes):
    """Minutes -> heures décimales (90 -> 1.50)."""
    return _arrondi(Decimal(minutes) / 60)


def duree_prevue(session):
    """Durée de la session, sinon la somme des demi-journées de l'émargement, sinon celle de la formation."""
    if session.duree_heures:
        return _arrondi(session.duree_heures)
    minutes = sum((datetime.combine(f.date, f.heure_fin) - datetime.combine(f.date, f.heure_debut)).seconds // 60
                  for f in session.feuilles_emargement.all())
    return _heures(minutes) if minutes else _arrondi(session.formation.duree_heures or ZERO)


def _numero_document(session, type_modele, **client):
    """N° du document le plus récent de ce type, généré pour ce client dans cette session ; '' sinon."""
    document = (DocumentGenere.objects.filter(session=session, type=type_modele, numero__isnull=False, **client)
                .order_by('-date_generation', '-id').first())
    return document.numero if document else ''


def adresse_entreprise(entreprise):
    """Adresse de facturation, sinon « adresse, code postal ville »."""
    ville = ' '.join(filter(None, (entreprise.code_postal, entreprise.ville)))
    return entreprise.adresse_facturation or ', '.join(filter(None, (entreprise.adresse, ville)))


def adresse_apprenant(apprenant):
    ville = ' '.join(filter(None, (apprenant.code_postal, apprenant.ville)))
    return ', '.join(filter(None, (apprenant.adresse, ville)))


def _deja_factures(session, sauf=None):
    """Apprenants qui ont une ligne dans une facture non annulée de la session ; `sauf` : brouillon en cours de
    modification (SCRUM-293), dont les apprenants restent à facturer."""
    lignes = LigneFacture.objects.filter(facture__session=session).exclude(facture__statut=Facture.Statut.ANNULEE)
    if sauf is not None:  # SCRUM-301 : un brouillon, ou deux factures liées
        lignes = lignes.exclude(facture__in=sauf if isinstance(sauf, (list, tuple)) else [sauf])
    return set(lignes.values_list('apprenant_id', flat=True))


def _salarie(session, apprenant, dossiers):
    """Un apprenant à facturer : heures de l'émargement (prévues, suivies arrondies au quart d'heure), dossier OPCO,
    adresse et n° de contrat (pour « Facturer un salarié à titre personnel »)."""
    heures = heures_de_la_session(session, apprenant)
    return {'id': apprenant.pk, 'nom': f'{apprenant.prenom} {apprenant.nom}',
            'heures_prevues': _texte(_heures(heures['prevues'])),
            'heures_realisees': _texte(_heures(heures['suivies_arrondies'])),
            'numero_dossier_opco': dossiers.get(apprenant.pk, ''),
            'adresse': apprenant.adresse, 'code_postal': apprenant.code_postal, 'ville': apprenant.ville,
            'numero_contrat': _numero_document(session, TypeModele.CONTRAT, apprenant=apprenant)}


def _client_entreprise(session, entreprise, salaries):
    return {'type': Facture.TypeClient.ENTREPRISE, 'id': entreprise.pk, 'nom': entreprise.raison_sociale,
            'adresse': adresse_entreprise(entreprise), 'siren': entreprise.siret[:9], 'financeur': entreprise.opco,
            'numero_convention': _numero_document(session, TypeModele.CONVENTION, entreprise=entreprise),
            'salaries': salaries}


def _clients(session, sauf=None):
    """Entreprises qui ont au moins un salarié à facturer (par raison sociale), puis les particuliers."""
    deja = _deja_factures(session, sauf)
    dossiers = dict(DossierOpco.objects.filter(session=session).values_list('apprenant_id', 'numero'))
    restants = [a for a in session_service._inscrits(session) if a.pk not in deja]
    entreprises = sorted({a.entreprise_cliente for a in restants if a.entreprise_cliente_id},
                         key=lambda e: (e.raison_sociale.lower(), e.pk))
    clients = [_client_entreprise(session, e, [_salarie(session, a, dossiers) for a in restants
                                               if a.entreprise_cliente_id == e.pk])
               for e in entreprises]
    for a in restants:
        if not a.entreprise_cliente_id:
            salarie = _salarie(session, a, dossiers)
            clients.append({'type': Facture.TypeClient.PARTICULIER, 'id': a.pk, 'nom': salarie['nom'], 'siren': '',
                            'financeur': '', 'adresse': adresse_apprenant(a),
                            'numero_convention': salarie['numero_contrat'], 'salaries': [salarie]})
    return clients


def _decimal(valeur):
    """Nombre saisi (1.5, « 1,5 ») -> Decimal ≥ 0 arrondi au centime ; None s'il n'est pas valable."""
    if isinstance(valeur, bool) or valeur is None:
        return None
    try:
        nombre = Decimal(str(valeur).strip().replace(',', '.'))
    except InvalidOperation:
        return None
    return _arrondi(nombre) if nombre.is_finite() and nombre >= 0 else None


def _date(valeur, defaut):
    try:
        return date.fromisoformat(valeur) if valeur else defaut
    except (TypeError, ValueError):
        return None


def _texte_saisi(donnees, champ):
    valeur = donnees.get(champ)
    return valeur.strip() if isinstance(valeur, str) else ''


# SCRUM-291 : financement d'un particulier (paiement personnel, France Travail sur Chorus Pro, CPF sur EDOF)
PERSONNEL, FRANCE_TRAVAIL, CPF = 'PERSONNEL', 'FRANCE_TRAVAIL', 'CPF'
CAISSE_DES_DEPOTS = 'Caisse des Dépôts (Mon Compte Formation)'
STRUCTURE_FRANCE_TRAVAIL = 'Complétez la structure France Travail et son SIRET.'
FINANCEURS_PUBLICS = (Facture.TypeClient.FRANCE_TRAVAIL, Facture.TypeClient.CPF)


def type_demande(facture):
    """Type du client tel que la fenêtre le choisit : un particulier financé par France Travail ou le CPF reste un
    « particulier » (SCRUM-291)."""
    return Facture.TypeClient.PARTICULIER if facture.type_client in FINANCEURS_PUBLICS else facture.type_client


def financement(facture):
    return {Facture.TypeClient.FRANCE_TRAVAIL: FRANCE_TRAVAIL, Facture.TypeClient.CPF: CPF}.get(facture.type_client, PERSONNEL)


def structure_france_travail(organisme):
    """{raison_sociale, siret} gardés pour le centre (vides la première fois)."""
    structure = StructureFranceTravail.objects.filter(organisme=organisme).first()
    return {'raison_sociale': structure.raison_sociale if structure else '', 'siret': structure.siret if structure else ''}


class CreationFacture:
    """Une demande de création : lecture des données, contrôles (une erreur par champ), puis enregistrement."""

    def __init__(self, utilisateur, session, donnees, brouillon=None):
        self.utilisateur, self.session, self.erreurs = utilisateur, session, []
        self.brouillon = brouillon  # SCRUM-293 : facture « Créée » modifiée
        self.organisme = utilisateur.organisme
        self.donnees = donnees if isinstance(donnees, dict) else {}
        client = self.donnees.get('client') if isinstance(self.donnees.get('client'), dict) else {}
        self.type_client, self.client_id = client.get('type'), client.get('id')
        self.entreprise = self.apprenant = None
        self.financeur = ''
        self.financement = PERSONNEL  # SCRUM-291
        self.lignes = []

    def erreur(self, champ, code, message):
        self.erreurs.append(_erreur_champ(champ, code, message))

    def _client(self):
        """Entreprise du centre, ou apprenant de la session (particulier, ou salarié facturé à titre personnel)."""
        if self.type_client == Facture.TypeClient.ENTREPRISE:
            self.entreprise = Entreprise.objects.filter(pk=self.client_id, organisme=self.organisme).first()
            self.financeur = _texte_saisi(self.donnees, 'financeur')
            if self.financeur and self.financeur not in OPCOS:
                self.erreur('financeur', 'CHOIX_INVALIDE', 'Choisissez un OPCO de la liste.')
        elif self.type_client == Facture.TypeClient.PARTICULIER:
            self.apprenant = self.session.apprenants.filter(pk=self.client_id).first()
            self.financement = self.donnees.get('financement') or PERSONNEL
            if self.financement not in (PERSONNEL, FRANCE_TRAVAIL, CPF):
                self.erreur('financement', 'CHOIX_INVALIDE', 'Choisissez un financement de la liste.')
        if not (self.entreprise or self.apprenant):
            self.erreur('client', 'CLIENT_INTROUVABLE', 'Choisissez un client de la liste.')
        elif self.brouillon is not None and self._autre_client():
            self.erreur('client', 'CLIENT_CHANGE', 'Le client d’un brouillon ne peut pas être changé : supprimez le brouillon.')

    def _autre_client(self):
        b = self.brouillon
        client_id = b.entreprise_id if b.type_client == Facture.TypeClient.ENTREPRISE else b.apprenant_id
        return self.type_client != type_demande(b) or self.client_id != client_id

    def _montants(self):
        """Durée et prix de la fenêtre : des nombres ≥ 0."""
        self.duree = _decimal(self.donnees.get('duree_prevue_heures'))
        if self.duree is None:
            self.erreur('duree_prevue_heures', 'NOMBRE_INVALIDE', 'Indiquez une durée positive ou nulle.')
        self.prix = _decimal(self.donnees.get('prix_unitaire_ht'))
        if self.prix is None:
            self.erreur('prix_unitaire_ht', 'MONTANT_INVALIDE', 'Indiquez un prix positif ou nul.')

    def _entete(self):
        """Dates, échéance et adresse d'un particulier."""
        d = self.donnees
        self.debut = _date(d.get('date_debut'), self.session.date_debut)
        self.fin = _date(d.get('date_fin'), self.session.date_fin)
        if self.debut is None or self.fin is None or self.fin < self.debut:
            self.erreur('date_fin', 'DATES_INVALIDES', 'Vérifiez les dates de début et de fin de la formation.')
        self.delai = d.get('delai_paiement') or self.organisme.delai_paiement
        if self.delai not in Organisme.DelaiPaiement.values:
            self.erreur('delai_paiement', 'CHOIX_INVALIDE', 'Choisissez une échéance de la liste.')
        adresse = d.get('adresse') if isinstance(d.get('adresse'), dict) else {}
        self.adresse = {'adresse': _texte_saisi(adresse, 'adresse')[:255],
                        'code_postal': _texte_saisi(adresse, 'code_postal')[:10],
                        'ville': _texte_saisi(adresse, 'ville')[:255]}
        if self.apprenant and self.financement == PERSONNEL and not all(self.adresse.values()):
            self.erreur('adresse', 'ADRESSE_OBLIGATOIRE', ADRESSE_OBLIGATOIRE)

    def _financeur_public(self):
        """SCRUM-291 : France Travail : structure (raison sociale, SIRET de 14 chiffres) et n° d'engagement d'au moins
        12 caractères (sinon Chorus Pro rejette la facture) ; CPF : n° de dossier."""
        d = self.donnees
        brute = d.get('structure') if isinstance(d.get('structure'), dict) else {}
        self.structure = {'raison_sociale': _texte_saisi(brute, 'raison_sociale')[:255],
                          'siret': re.sub(r'\s', '', _texte_saisi(brute, 'siret'))}
        self.numero_engagement = _texte_saisi(d, 'numero_engagement')[:50] if self.financement == FRANCE_TRAVAIL else ''
        self.numero_dossier_cpf = _texte_saisi(d, 'numero_dossier_cpf')[:50] if self.financement == CPF else ''
        if self.financement == FRANCE_TRAVAIL:
            if not (self.structure['raison_sociale'] and re.fullmatch(r'\d{14}', self.structure['siret'])):
                self.erreur('structure', 'STRUCTURE_FRANCE_TRAVAIL', STRUCTURE_FRANCE_TRAVAIL)
            if len(re.sub(r'\s', '', self.numero_engagement)) < 12:
                self.erreur('numero_engagement', 'ENGAGEMENT_TROP_COURT',
                            'Le n° de convention France Travail doit faire au moins 12 caractères.')
        if self.financement == CPF and not self.numero_dossier_cpf:
            self.erreur('numero_dossier_cpf', 'DOSSIER_CPF_REQUIS', 'Indiquez le n° de dossier CPF.')

    def _peut_facturer(self, apprenant, deja):
        """L'apprenant est de la session, sans facture, et c'est bien un salarié de l'entreprise (ou le particulier)."""
        if apprenant is None or apprenant.pk in deja:
            return False
        if self.entreprise:
            return apprenant.entreprise_cliente_id == self.entreprise.pk
        return apprenant.pk == self.apprenant.pk

    def _ligne(self, brute, inscrits, deja):
        """Une ligne : apprenant, heures entre 0 et la durée, montant ≥ 0, n° de dossier si le financeur est un OPCO."""
        apprenant = inscrits.get(brute.get('apprenant')) if isinstance(brute, dict) else None
        cle = f'lignes.{apprenant.pk if apprenant else "?"}'
        if not self._peut_facturer(apprenant, deja):
            self.erreur(f'{cle}.apprenant', 'APPRENANT_NON_FACTURABLE',
                        'Cet apprenant n’est pas à facturer dans cette facture (déjà facturé ou d’un autre client).')
            return None
        heures, montant = _decimal(brute.get('heures_realisees')), _decimal(brute.get('montant_ht'))
        if heures is None or (self.duree is not None and heures > self.duree):
            self.erreur(f'{cle}.heures_realisees', 'HEURES_INVALIDES',
                        'Les heures réalisées doivent être entre 0 et la durée prévue.')
        if montant is None:
            self.erreur(f'{cle}.montant_ht', 'MONTANT_INVALIDE', 'Indiquez un montant positif ou nul.')
        dossier = _texte_saisi(brute, 'numero_dossier_opco')[:100] if self.entreprise else ''
        if self.financeur and not dossier:
            self.erreur(f'{cle}.numero_dossier_opco', 'DOSSIER_OPCO_REQUIS', DOSSIER_OBLIGATOIRE)
        return {'apprenant': apprenant, 'heures': heures, 'montant': montant, 'dossier': dossier}

    def _lignes(self):
        lignes = self.donnees.get('lignes') if isinstance(self.donnees.get('lignes'), list) else []
        if not lignes:
            self.erreur('lignes', 'AUCUNE_LIGNE', 'Cochez au moins un salarié.')
        inscrits = {a.pk: a for a in self.session.apprenants.all()}
        deja = _deja_factures(self.session, self.brouillon)
        self.lignes = [ligne for ligne in (self._ligne(b, inscrits, deja) for b in lignes) if ligne]

    def _controler(self):
        """Tous les contrôles ; les erreurs s'accumulent dans `self.erreurs`."""
        self._client()
        self._montants()
        self._entete()
        if self.entreprise or self.apprenant:
            self._lignes()
        self._financeur_public()

    def verifier(self):
        if self.session.statut == self.session.Statut.ANNULEE:
            raise DonneesInvalides([_erreur_champ('session', 'SESSION_ANNULEE', SESSION_ANNULEE)])
        self._controler()
        if self.erreurs:
            raise DonneesInvalides(self.erreurs)

    def _figer_client(self):
        """Nom, adresse et SIREN recopiés dans la facture ; adresse du particulier, OPCO de l'entreprise enregistrés."""
        if self.entreprise:
            if self.financeur and self.entreprise.opco != self.financeur:
                Entreprise.objects.filter(pk=self.entreprise.pk).update(opco=self.financeur)
            return (Facture.TypeClient.ENTREPRISE, self.entreprise.raison_sociale, adresse_entreprise(self.entreprise),
                    self.entreprise.siret[:9])
        if self.financement == FRANCE_TRAVAIL:  # SCRUM-291 : structure gardée pour les prochaines factures
            StructureFranceTravail.objects.update_or_create(organisme=self.organisme, defaults=self.structure)
            return (Facture.TypeClient.FRANCE_TRAVAIL, self.structure['raison_sociale'], 'Dépôt via Chorus Pro',
                    self.structure['siret'][:9])
        if self.financement == CPF:
            return Facture.TypeClient.CPF, CAISSE_DES_DEPOTS, 'Déclaration via EDOF', ''
        Apprenant.objects.filter(pk=self.apprenant.pk).update(**self.adresse)
        nom = f'{self.apprenant.prenom} {self.apprenant.nom}'
        ville = f"{self.adresse['code_postal']} {self.adresse['ville']}"
        return Facture.TypeClient.PARTICULIER, nom, f"{self.adresse['adresse']}, {ville}", ''

    def _tracer(self, ligne, champ, calcule, saisi):
        """Toute valeur saisie différente du calcul est tracée (qui, quand, ancienne et nouvelle valeur)."""
        if calcule != saisi:
            ModificationFacture.objects.create(ligne=ligne, champ=champ, ancienne_valeur=calcule, nouvelle_valeur=saisi,
                                               utilisateur=self.utilisateur)

    def _ajouter_ligne(self, facture, ligne, prix_calcule, part=None):
        """Une ligne ; `part` (SCRUM-301) : montant facturé quand le montant du salarié est partagé entre l'OPCO et
        l'entreprise (le montant complet est gardé dans montant_total_ht, la trace porte sur le montant saisi)."""
        apprenant = ligne['apprenant']
        heures_calculees = _heures(heures_de_la_session(self.session, apprenant)['suivies_arrondies'])
        creee = LigneFacture.objects.create(
            facture=facture, apprenant=apprenant, heures_prevues=self.duree, heures_realisees=ligne['heures'],
            numero_dossier_opco=ligne['dossier'], montant_ht=ligne['montant'] if part is None else part,
            montant_total_ht=None if part is None else ligne['montant'], heures_calculees=heures_calculees,
            montant_calcule=prix_calcule)
        self._tracer(creee, ModificationFacture.Champ.HEURES, heures_calculees, ligne['heures'])
        self._tracer(creee, ModificationFacture.Champ.MONTANT, prix_calcule, ligne['montant'])
        if ligne['dossier']:
            DossierOpco.objects.update_or_create(session=self.session, apprenant=apprenant,
                                                 defaults={'numero': ligne['dossier']})

    def _totaux(self, montants):
        total_ht = sum(montants, ZERO)
        total_tva = ZERO if self.organisme.exonere_tva else _arrondi(total_ht * TVA)
        return {'total_ht': total_ht, 'total_tva': total_tva, 'total_ttc': total_ht + total_tva}

    def _valeurs_communes(self):
        """Ce que toutes les factures de cette fenêtre ont en commun (convention, financeur, dates, durée, prix…)."""
        return {'numero_convention': _texte_saisi(self.donnees, 'numero_convention')[:30], 'financeur': self.financeur,
                'date_debut_formation': self.debut, 'date_fin_formation': self.fin, 'duree_prevue_heures': self.duree,
                'prix_unitaire_ht': self.prix, 'delai_paiement': self.delai}

    @transaction.atomic
    def enregistrer(self):
        type_client, nom, adresse, siren = self._figer_client()
        valeurs = {
            'type_client': type_client, 'entreprise': self.entreprise, 'apprenant': self.apprenant, 'client_nom': nom,
            'client_adresse': adresse[:500], 'client_siren': siren, **self._valeurs_communes(),
            'numero_engagement': self.numero_engagement, 'numero_dossier_cpf': self.numero_dossier_cpf,
            **self._totaux(ligne['montant'] for ligne in self.lignes)}
        if self.brouillon is None:
            facture = Facture.objects.create(organisme=self.organisme, session=self.session, cree_par=self.utilisateur,
                                             **valeurs)
        else:  # SCRUM-293 : mêmes valeurs, lignes remplacées
            facture = self.brouillon
            for champ, valeur in valeurs.items():
                setattr(facture, champ, valeur)
            facture.save(update_fields=list(valeurs))
            facture.lignes.all().delete()
        prix_calcule = prix_par_apprenant(self.session, self.organisme)
        for ligne in self.lignes:
            self._ajouter_ligne(facture, ligne, prix_calcule)
        return facture


BROUILLON_NON_MODIFIABLE = 'Une facture envoyée ne peut pas être modifiée.'
BROUILLON_NON_SUPPRIMABLE = 'Une facture envoyée ne peut pas être supprimée : annulez-la par un avoir.'


def _brouillon(utilisateur, facture_id, message):
    """SCRUM-293 : la facture du centre (404 sinon), seulement si elle est « Créée » (409 `message` sinon)."""
    facture = (Facture.objects.select_related('session__formation', 'entreprise', 'apprenant')
               .filter(pk=facture_id, organisme_id=utilisateur.organisme_id).first())
    if facture is None:
        raise ErreurMetier('FACTURE_INTROUVABLE', 'Facture introuvable', 404)
    if facture.statut != Facture.Statut.CREEE:
        raise ErreurMetier('FACTURE_ENVOYEE', message, 409)
    return facture


def _valeurs_brouillon(facture):
    """Les valeurs du brouillon, pour pré-remplir la fenêtre en mode modification (SCRUM-293)."""
    client_id = facture.entreprise_id if facture.type_client == Facture.TypeClient.ENTREPRISE else facture.apprenant_id
    a = facture.apprenant
    return {'id': facture.pk, 'client': {'type': type_demande(facture), 'id': client_id},
            'financement': financement(facture), 'numero_engagement': facture.numero_engagement,
            'numero_dossier_cpf': facture.numero_dossier_cpf,
            'structure': ({'raison_sociale': facture.client_nom, 'siret': structure_france_travail(facture.organisme)['siret']}
                          if facture.type_client == Facture.TypeClient.FRANCE_TRAVAIL else None),
            'date_debut': facture.date_debut_formation, 'date_fin': facture.date_fin_formation,
            'duree_prevue_heures': _texte(facture.duree_prevue_heures), 'prix_unitaire_ht': _texte(facture.prix_unitaire_ht),
            'numero_convention': facture.numero_convention, 'financeur': facture.financeur,
            'delai_paiement': facture.delai_paiement,
            'adresse': {'adresse': a.adresse, 'code_postal': a.code_postal, 'ville': a.ville} if a else None,
            'lignes': [{'apprenant': ligne.apprenant_id, 'heures_realisees': _texte(ligne.heures_realisees),
                        'numero_dossier_opco': ligne.numero_dossier_opco, 'montant_ht': _texte(ligne.montant_ht)}
                       for ligne in facture.lignes.order_by('id')]}


def _liee_brouillon(facture):
    """SCRUM-301 : la facture liée d'un brouillon (part de l'OPCO ou reste à charge), si elle existe ; 409 si elle a
    déjà été envoyée (elle s'annule par un avoir)."""
    liee = facture.facture_liee
    if liee is not None and liee.statut != Facture.Statut.CREEE:
        raise ErreurMetier('FACTURE_LIEE_ENVOYEE', f'Cette facture est liée à {liee.numero}, déjà envoyée : annulez-la par un avoir.', 409)
    return liee


def _creation(utilisateur, session, donnees, brouillon=None):
    """La création qui convient : l'OPCO paie directement (SCRUM-301) ou la création habituelle (SCRUM-288)."""
    if isinstance(donnees, dict) and donnees.get('qui_paie') == 'OPCO':
        from quali_formation.subrogation import (
            CreationSubrogation,  # import ici : il importe ce module
        )
        return CreationSubrogation(utilisateur, session, donnees)
    return CreationFacture(utilisateur, session, donnees, brouillon)


def _resumes(factures):
    """La 1re facture, et toutes les factures créées dans `factures` (SCRUM-301 : une ou deux)."""
    resumes = [resume_facture(Facture.objects.prefetch_related('lignes__apprenant', 'paiements').get(pk=f.pk),
                              timezone.localdate()) for f in factures]
    return {**resumes[0], 'factures': resumes}


class CreationFactureService:
    @staticmethod
    def _coordonnees_opco(organisme, clients):
        """SCRUM-301 : coordonnées gardées de l'OPCO de chaque entreprise (pré-remplies si l'OPCO paie directement)."""
        from quali_formation.subrogation import (
            coordonnees_opco,  # import ici : il importe ce module
        )
        structure = structure_france_travail(organisme)  # SCRUM-291 : particuliers financés par France Travail
        for client in clients:
            if client['type'] == Facture.TypeClient.ENTREPRISE:
                client['coordonnees_opco'] = coordonnees_opco(organisme, client['financeur'])
            else:
                client['structure_france_travail'] = structure
        return clients

    def preparer(self, utilisateur, session_id, facture_id=None):
        """GET /sessions/<id>/factures/preparation/ : valeurs pré-remplies de la fenêtre « Nouvelle facture ».
        SCRUM-293 : `?facture=<id>` : brouillon à modifier (ses apprenants sont proposés, ses valeurs dans `brouillon`).
        SCRUM-301 : coordonnées de l'OPCO par entreprise ; brouillon lié : ses deux factures sont reprises."""
        session = session_service._session_du_centre(utilisateur, session_id)
        organisme = utilisateur.organisme
        brouillon = _brouillon(utilisateur, facture_id, BROUILLON_NON_MODIFIABLE) if facture_id else None
        if brouillon is not None and brouillon.session_id != session.pk:
            raise ErreurMetier('FACTURE_INTROUVABLE', 'Facture introuvable', 404)
        liee = _liee_brouillon(brouillon) if brouillon is not None else None
        sauf = [f for f in (brouillon, liee) if f is not None] or None
        preparation = {'session': {'date_debut': session.date_debut, 'date_fin': session.date_fin,
                                   'duree_prevue_heures': _texte(duree_prevue(session)),
                                   'prix_par_apprenant': _texte(prix_par_apprenant(session, organisme))},
                       'delai_paiement': organisme.delai_paiement, 'exonere_tva': organisme.exonere_tva,
                       'opcos': list(OPCOS), 'clients': self._coordonnees_opco(organisme, _clients(session, sauf))}
        if brouillon is not None:
            preparation['brouillon'] = {**_valeurs_brouillon(brouillon), 'qui_paie': 'ENTREPRISE'}
            if brouillon.subrogation or liee is not None:
                from quali_formation.subrogation import (
                    valeurs_subrogation,  # import ici : il importe ce module
                )
                preparation['brouillon'].update(valeurs_subrogation(brouillon))
        return preparation

    def modifier(self, utilisateur, facture_id, donnees):
        """PUT /factures/<id>/ (SCRUM-293) : mêmes données et contrôles que la création ; lignes remplacées, totaux
        recalculés, modifications tracées ; 409 si la facture n'est plus un brouillon. SCRUM-301 : brouillon lié, ou
        l'OPCO paie : les factures du brouillon sont supprimées puis recréées (409 si la facture liée a été envoyée)."""
        brouillon = _brouillon(utilisateur, facture_id, BROUILLON_NON_MODIFIABLE)
        liee = _liee_brouillon(brouillon)
        recreer = brouillon.subrogation or liee is not None or (isinstance(donnees, dict) and donnees.get('qui_paie') == 'OPCO')
        with transaction.atomic():
            if recreer:
                for facture in (liee, brouillon):
                    if facture is not None:
                        facture.delete()
            creation = _creation(utilisateur, brouillon.session, donnees, None if recreer else brouillon)
            creation.verifier()
            factures = creation.enregistrer()
        return _resumes(factures if isinstance(factures, list) else [factures])

    def supprimer(self, utilisateur, facture_id):
        """DELETE /factures/<id>/ (SCRUM-293) : le brouillon et ses lignes ; ses apprenants redeviennent à facturer
        (dossiers OPCO et adresses gardés) ; 409 si la facture a été envoyée. SCRUM-301 : sa facture liée encore en
        brouillon est supprimée aussi ; 409 si elle a été envoyée."""
        brouillon = _brouillon(utilisateur, facture_id, BROUILLON_NON_SUPPRIMABLE)
        liee = _liee_brouillon(brouillon)
        with transaction.atomic():
            brouillon.delete()
            if liee is not None:
                liee.delete()

    def creer(self, utilisateur, session_id, donnees):
        """POST /sessions/<id>/factures/ : facture « Créée » (sans numéro), une ligne par salarié ; 400 (liste
        « erreurs ») si une information est invalide, rien n'est créé. SCRUM-301 : `qui_paie` OPCO : une ou deux
        factures (part de l'OPCO, reste à charge), toutes dans `factures`."""
        session = session_service._session_du_centre(utilisateur, session_id)
        creation = _creation(utilisateur, session, donnees)
        creation.verifier()
        factures = creation.enregistrer()
        return _resumes(factures if isinstance(factures, list) else [factures])


creation_facture_service = CreationFactureService()
