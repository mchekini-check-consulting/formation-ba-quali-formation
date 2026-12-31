from datetime import time
from decimal import Decimal

from django.db import models

# Statut « Annulée » commun aux sessions, aux demandes de signature et aux factures (un seul texte, SonarQube)
STATUT_ANNULEE = 'ANNULEE', 'Annulée'


class Item(models.Model):
    """Ressource générique exposée par /items, modèle à renommer par l'équipe."""

    nom = models.CharField(max_length=200)
    description = models.CharField(max_length=1000, null=True, blank=True)
    cree_le = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "item"
        ordering = ("id",)


class Formation(models.Model):
    """Une formation du catalogue ; les réponses aux 13 blocs Qualiopi sont dans `valeurs` (JSON)."""

    class Modalite(models.TextChoices):
        PRESENTIEL = 'PRESENTIEL', 'Présentiel'
        DISTANCIEL = 'DISTANCIEL', 'Distanciel'
        MIXTE = 'MIXTE', 'Mixte'

    # RG23
    class Statut(models.TextChoices):
        BROUILLON = 'BROUILLON', 'Brouillon'
        INCOMPLETE = 'INCOMPLETE', 'Incomplète selon Qualiopi'
        VALIDEE = 'VALIDEE', 'Validée'
        ARCHIVEE = 'ARCHIVEE', 'Archivée'  # SCRUM-23

    # RG24 : seulement pour les formations validées ou incomplètes
    class Publication(models.TextChoices):
        A_PUBLIER = 'A_PUBLIER', 'À publier'
        PUBLIEE = 'PUBLIEE', 'Publiée'

    # RG03 : FOR-AAAA-NNN, attribuée au premier enregistrement
    reference = models.CharField(max_length=12, unique=True)
    # RG04 : 1 à la création, +1 à chaque modification enregistrée
    version = models.PositiveIntegerField(default=1)
    intitule = models.CharField(max_length=255)
    # RG02 : facultatives en brouillon
    duree_heures = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    modalite = models.CharField(max_length=10, choices=Modalite.choices, default=Modalite.PRESENTIEL)
    statut = models.CharField(max_length=10, choices=Statut.choices, default=Statut.BROUILLON)
    publication = models.CharField(max_length=10, choices=Publication.choices, blank=True, default='')
    organisme = models.CharField(max_length=255, default='Cap Compétences')
    preparee_par = models.CharField(max_length=255, default='Camille Laurent')
    valeurs = models.JSONField(default=dict, blank=True)
    autres_informations = models.JSONField(default=list, blank=True)  # [{titre, contenu}]
    # SCRUM-309 : blocs proposés par l'IA pas encore validés (ids de blocs.py) et source de chaque champ proposé
    # ({clé de question: PDF | IA | PARAMETRES | FORMATIONS}) ; un brouillon rouvert garde ses marques « à relire »
    ia_a_relire = models.JSONField(default=list, blank=True)
    ia_sources = models.JSONField(default=dict, blank=True)
    # Compte qui a créé la formation : lui seul la voit et la modifie (formations_visibles dans services.py).
    # Vide pour les formations créées avant cette règle : elles ne sont plus visibles par personne.
    proprietaire = models.ForeignKey('Utilisateur', on_delete=models.SET_NULL, null=True, blank=True,
                                     related_name='formations')
    date_creation = models.DateTimeField(auto_now_add=True)
    date_mise_a_jour = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ('-date_mise_a_jour', '-id')  # RG29

    def __str__(self):
        return f'{self.reference} — {self.intitule}'


class Sequence(models.Model):
    """Une séquence du programme (RG17, RG18)."""

    class Modalite(models.TextChoices):
        PRESENTIEL = 'PRESENTIEL', 'Présentiel'
        DISTANCIEL_SYNCHRONE = 'DISTANCIEL_SYNCHRONE', 'Distanciel synchrone (classe virtuelle)'
        DISTANCIEL_ASYNCHRONE = 'DISTANCIEL_ASYNCHRONE', 'Distanciel asynchrone (e-learning)'

    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name='sequences')
    ordre = models.PositiveIntegerField(default=0)
    titre = models.CharField(max_length=255)
    duree_heures = models.DecimalField(max_digits=7, decimal_places=2)
    # SCRUM-110 : plus saisi (remplacé par les liens vers les objectifs, SequenceObjectif) ; gardé pour les anciennes données
    objectif_vise = models.CharField(max_length=500, blank=True, default='')
    modalite = models.CharField(max_length=25, choices=Modalite.choices)
    contenu = models.TextField()
    methodes_activites = models.TextField()
    supports = models.TextField(blank=True)
    evaluation = models.CharField(max_length=255, blank=True)

    class Meta:
        ordering = ('ordre', 'id')

    def __str__(self):
        return self.titre


class FormationObjectif(models.Model):
    """Un objectif de la formation (SCRUM-110). La lettre n'est pas stockée : elle vient de l'ordre (RG-110-2)."""

    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name='objectifs')
    ordre = models.PositiveIntegerField(default=0)
    libelle = models.CharField(max_length=500)

    class Meta:
        db_table = 'formation_objectif'
        ordering = ('ordre', 'id')

    def __str__(self):
        return self.libelle


class SequenceObjectif(models.Model):
    """Lien entre une séquence et un objectif (SCRUM-110). Facultatif, plusieurs objectifs possibles (RG-110-6)."""

    sequence = models.ForeignKey(Sequence, on_delete=models.CASCADE, related_name='liens_objectifs')
    objectif = models.ForeignKey(FormationObjectif, on_delete=models.CASCADE, related_name='liens_sequences')

    class Meta:
        db_table = 'formation_sequence_objectif'
        constraints = (models.UniqueConstraint(fields=('sequence', 'objectif'), name='sequence_objectif_unique'),)


# SCRUM-206 : objet et texte standard des e-mails d'envoi (texte de la SCRUM-175) ; crochets remplacés à l'envoi
OBJET_EMAIL_STANDARD = '[Document] – [Formation]'
TEXTE_EMAIL_STANDARD = (
    'Bonjour [Prénom],\n\n'
    'Vous trouverez ci-joint [Documents] concernant la formation « [Formation] », du [Début] au [Fin].\n\n'
    'Merci de répondre à ce questionnaire : [Questionnaire]\n\n'
    'Cordialement,\n'
    '[Organisme]'
)


class Organisme(models.Model):
    """Centre de formation (SCRUM-221) : une ligne par centre, créée à l'enregistrement du formulaire de première
    connexion. Raison sociale, SIRET et adresse obligatoires ; les autres informations sont facultatives.
    Le logo n'est pas encore enregistré (stockage traité dans une US dédiée)."""

    # Identité de l'organisme
    raison_sociale = models.CharField(max_length=255)
    siret = models.CharField(max_length=14)
    numero_declaration_activite = models.CharField(max_length=11, blank=True, default='')
    region_nda = models.CharField(max_length=100, blank=True, default='')
    adresse = models.CharField(max_length=500)
    ville_signature = models.CharField(max_length=100, blank=True, default='')
    # Représentant et contacts
    representant_legal = models.CharField(max_length=200, blank=True, default='')
    fonction_representant = models.CharField(max_length=100, blank=True, default='')
    email_contact = models.EmailField(max_length=254, blank=True, default='')
    telephone = models.CharField(max_length=30, blank=True, default='')
    referent_handicap = models.CharField(max_length=200, blank=True, default='')
    contact_stagiaires = models.CharField(max_length=254, blank=True, default='')
    contact_assistance_technique = models.CharField(max_length=254, blank=True, default='')
    # Conditions de vente
    regime_tva = models.CharField(max_length=255, blank=True, default='')
    penalites_retard = models.CharField(max_length=255, blank=True, default='')
    delai_annulation = models.CharField(max_length=100, blank=True, default='')
    montant_dedit = models.CharField(max_length=255, blank=True, default='')
    conditions_abandon = models.CharField(max_length=500, blank=True, default='')
    mediateur_consommation = models.CharField(max_length=255, blank=True, default='')
    ville_tribunal = models.CharField(max_length=100, blank=True, default='')
    date_creation = models.DateTimeField(auto_now_add=True)
    # E-mails d'envoi (SCRUM-206, page Paramètres) : adresse d'expédition et de réponse, vide tant que le gestionnaire
    # ne l'a pas renseignée (aucun envoi ne part alors) ; objet et texte : le standard tant qu'ils ne sont pas modifiés
    email_envoi = models.EmailField(max_length=254, blank=True, default='')
    objet_email = models.CharField(max_length=255, default=OBJET_EMAIL_STANDARD)
    texte_email = models.TextField(default=TEXTE_EMAIL_STANDARD)
    # SCRUM-263 (RG-E34) : paramètres d'émargement, pour toutes les sessions du centre (Paramètres › Émargement).
    # Rappel : 0 = pas de rappel. Horaires des demi-journées : par défaut, faute de planning par demi-journée
    # (décision BA du 04/12/2026) ; une demi-journée se change ensuite seule (RG-E50)
    emargement_retard_minutes = models.PositiveSmallIntegerField(default=15)
    emargement_rappel_minutes = models.PositiveSmallIntegerField(default=10)
    emargement_alerte_absences = models.PositiveSmallIntegerField(default=2)
    emargement_avis_absence = models.BooleanField(default=True)
    emargement_prevenir_entreprise = models.BooleanField(default=False)
    emargement_matin_debut = models.TimeField(default=time(9, 0))
    emargement_matin_fin = models.TimeField(default=time(12, 30))
    emargement_apres_midi_debut = models.TimeField(default=time(13, 30))
    emargement_apres_midi_fin = models.TimeField(default=time(17, 0))

    # SCRUM-299 : paramètres de facturation (Paramètres › Facturation), réservés au gestionnaire. IBAN et BIC enregistrés
    # sans espaces et en majuscules ; regime_tva (plus haut) est calculé depuis exonere_tva à l'enregistrement
    class FormeJuridique(models.TextChoices):
        SARL = 'SARL', 'SARL'
        SAS = 'SAS', 'SAS'
        SASU = 'SASU', 'SASU'
        EURL = 'EURL', 'EURL'
        EI = 'EI', 'EI'
        ASSOCIATION = 'ASSOCIATION', 'Association'
        AUTRE = 'AUTRE', 'Autre'

    class AffichageMontants(models.TextChoices):
        TTC = 'TTC', 'En TTC'
        HT = 'HT', 'En HT'

    class DelaiPaiement(models.TextChoices):
        TRENTE_JOURS = '30', '30 jours'
        QUARANTE_CINQ_JOURS = '45', '45 jours'
        RECEPTION = 'RECEPTION', 'À réception'

    forme_juridique = models.CharField(max_length=20, choices=FormeJuridique.choices, blank=True, default='')
    capital_social = models.CharField(max_length=30, blank=True, default='')
    rcs = models.CharField(max_length=100, blank=True, default='')
    tva_intracommunautaire = models.CharField(max_length=20, blank=True, default='')
    iban = models.CharField(max_length=34, blank=True, default='')
    bic = models.CharField(max_length=11, blank=True, default='')
    exonere_tva = models.BooleanField(default=True)
    affichage_montants = models.CharField(max_length=3, choices=AffichageMontants.choices, default=AffichageMontants.TTC)
    delai_paiement = models.CharField(max_length=10, choices=DelaiPaiement.choices, default=DelaiPaiement.TRENTE_JOURS)
    indemnite_recouvrement = models.DecimalField(max_digits=8, decimal_places=2, default=Decimal(40))
    # SCRUM-307 (RG9) : option « IA activée », réglée par le support (admin Django) ; désactivée, les boutons IA
    # n'apparaissent pas et le service IA répond « indisponible »
    ia_active = models.BooleanField(default=True)

    class Meta:
        db_table = 'organisme'
        ordering = ('id',)

    def __str__(self):
        return self.raison_sociale


class Entreprise(models.Model):
    """Entreprise cliente du centre (SCRUM-112, table minimale ; complétée par SCRUM-113 et SCRUM-120).
    Un apprenant salarié peut y être rattaché."""

    raison_sociale = models.CharField(max_length=255)
    siret = models.CharField(max_length=14)
    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='entreprises')
    # SCRUM-120 : OPCO (aucune saisie pour l'instant : « À confirmer »)
    opco = models.CharField(max_length=100, blank=True, default='')
    # SCRUM-113 : informations de l'établissement (remplies depuis l'annuaire, modifiables) ; adresse, code postal et
    # ville obligatoires à la création. Vides pour les entreprises créées avant.
    forme_juridique = models.CharField(max_length=100, blank=True, default='')
    code_naf = models.CharField(max_length=10, blank=True, default='')
    adresse = models.CharField(max_length=255, blank=True, default='')
    code_postal = models.CharField(max_length=10, blank=True, default='')
    ville = models.CharField(max_length=255, blank=True, default='')
    adresse_facturation = models.CharField(max_length=255, blank=True, default='')  # vide : identique à l'adresse
    email = models.EmailField(max_length=255, blank=True, default='')

    # Interlocuteur principal, facultatif (prénom et nom affichés dans la liste, SCRUM-120)
    class Role(models.TextChoices):
        RESSOURCES_HUMAINES = 'RESSOURCES_HUMAINES', 'Ressources humaines'
        MANAGER = 'MANAGER', 'Manager'
        COMPTABILITE = 'COMPTABILITE', 'Comptabilité'
        DIRIGEANT = 'DIRIGEANT', 'Dirigeant'

    interlocuteur_prenom = models.CharField(max_length=100, blank=True, default='')
    interlocuteur_nom = models.CharField(max_length=100, blank=True, default='')
    interlocuteur_role = models.CharField(max_length=30, choices=Role.choices, blank=True, default='')
    interlocuteur_email = models.EmailField(max_length=255, blank=True, default='')
    interlocuteur_telephone = models.CharField(max_length=10, blank=True, default='')

    class Meta:
        db_table = 'entreprise'
        ordering = ('raison_sociale', 'id')
        # SCRUM-113 : un SIRET une seule fois par centre (un autre centre peut enregistrer la même entreprise)
        constraints = (models.UniqueConstraint(fields=('siret', 'organisme'), name='entreprise_siret_unique_par_centre'),)

    def __str__(self):
        return self.raison_sociale


class Formateur(models.Model):
    """Un formateur, que l'on peut rattacher aux sessions (SCRUM-25 ; création : SCRUM-26)."""

    prenom = models.CharField(max_length=100)
    nom = models.CharField(max_length=100)
    email = models.EmailField(max_length=255)
    specialites = models.CharField(max_length=255, blank=True)
    # SCRUM-166 : vide = « Individuel »
    entreprise = models.CharField(max_length=255, blank=True, default='')

    # SCRUM-119 : statut et n° de déclaration d'activité (NDA, 11 chiffres, pour un sous-traitant), facultatifs.
    # Vides pour les formateurs créés avant.
    class Statut(models.TextChoices):
        SALARIE = 'SALARIE', 'Salarié'
        SOUS_TRAITANT = 'SOUS_TRAITANT', 'Sous-traitant'

    statut = models.CharField(max_length=20, choices=Statut.choices, blank=True, default='')
    numero_nda = models.CharField(max_length=11, blank=True, default='')
    # SCRUM-262 : téléphone (10 chiffres, facultatif), pour le code de signature par SMS (RG-S19)
    telephone = models.CharField(max_length=10, blank=True, default='')

    # SCRUM-221 : centre du formateur ; vide pour ceux créés avant (invisibles depuis)
    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, null=True, blank=True, related_name='formateurs')

    class Meta:
        db_table = 'formateur'
        ordering = ('nom', 'prenom', 'id')

    def __str__(self):
        return f'{self.prenom} {self.nom}'


class FormateurDocument(models.Model):
    """Un document d'un formateur (SCRUM-119) : son CV (1 au plus) ou un diplôme (5 au plus). Le fichier lui-même
    est enregistré en base, dans `contenu` (pas de stockage de fichiers dans le projet)."""

    class Type(models.TextChoices):
        CV = 'CV', 'CV'
        DIPLOME = 'DIPLOME', 'Diplôme'

    formateur = models.ForeignKey(Formateur, on_delete=models.CASCADE, related_name='documents')
    type = models.CharField(max_length=10, choices=Type.choices)
    nom_fichier = models.CharField(max_length=255)
    format = models.CharField(max_length=10)  # extension, en minuscules : pdf, jpg, jpeg, png, doc, docx
    taille = models.PositiveIntegerField()  # en octets
    contenu = models.BinaryField()
    date_ajout = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'formateur_document'
        ordering = ('date_ajout', 'id')

    def __str__(self):
        return self.nom_fichier


class Apprenant(models.Model):
    """Un apprenant, que l'on peut inscrire aux sessions (SCRUM-25 ; création : SCRUM-27)."""

    prenom = models.CharField(max_length=100)
    nom = models.CharField(max_length=100)
    email = models.EmailField(max_length=255)
    # SCRUM-166 : vide = « Individuel ». Ancien texte libre, affiché en secours depuis SCRUM-112
    entreprise = models.CharField(max_length=255, blank=True, default='')

    # SCRUM-112 : téléphone (10 chiffres), statut, entreprise cliente et poste (ces deux derniers pour un salarié).
    # Vides pour les apprenants créés avant.
    class Statut(models.TextChoices):
        SALARIE = 'SALARIE', 'Salarié'
        DEMANDEUR_EMPLOI = 'DEMANDEUR_EMPLOI', 'Demandeur d’emploi'
        INDEPENDANT = 'INDEPENDANT', 'Indépendant'
        PARTICULIER = 'PARTICULIER', 'Particulier'

    telephone = models.CharField(max_length=10, blank=True, default='')
    statut = models.CharField(max_length=20, choices=Statut.choices, blank=True, default='')
    entreprise_cliente = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True,
                                           db_column='entreprise_id', related_name='apprenants')
    poste = models.CharField(max_length=255, blank=True, default='')
    # SCRUM-288 : adresse, obligatoire pour facturer un particulier (saisie dans la fenêtre « Nouvelle facture »)
    adresse = models.CharField(max_length=255, blank=True, default='')
    code_postal = models.CharField(max_length=10, blank=True, default='')
    ville = models.CharField(max_length=255, blank=True, default='')

    # SCRUM-221 : centre du apprenant ; vide pour ceux créés avant (invisibles depuis)
    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, null=True, blank=True, related_name='apprenants')

    class Meta:
        db_table = 'apprenant'
        ordering = ('nom', 'prenom', 'id')

    def __str__(self):
        return f'{self.prenom} {self.nom}'


class SessionsCreees(models.Manager):
    """SCRUM-294 : sessions créées seulement (« Prévue » ou « Annulée »). Un brouillon n'existe que dans la liste des
    sessions (onglet « Brouillons ») : ni fiche, ni plan d'envoi, ni envoi, ni émargement, ni compteur, ni planning
    (décision BA). Gestionnaire par défaut : aussi celui des liens (formation.sessions, formateur.sessions…)."""

    def get_queryset(self):
        return super().get_queryset().exclude(statut=Session.Statut.BROUILLON)


class Session(models.Model):
    """Une session de la formation (RG38, SCRUM-25)."""

    # SCRUM-166 : mêmes modalités que la formation (les sessions « Classe virtuelle » sont devenues « Distanciel »)
    Modalite = Formation.Modalite

    class Statut(models.TextChoices):
        PREVUE = 'PREVUE', 'Prévue'
        ANNULEE = STATUT_ANNULEE  # SCRUM-32 : fiche en lecture seule, plus aucun envoi
        BROUILLON = 'BROUILLON', 'Brouillon'  # SCRUM-294 : seule la formation est obligatoire

    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name='sessions')
    # SCRUM-294 : vides possibles pour un brouillon seulement (une session créée a toujours ses dates)
    date_debut = models.DateField(null=True, blank=True)
    date_fin = models.DateField(null=True, blank=True)
    # Champs ajoutés par SCRUM-25, plus demandés depuis SCRUM-166 (conservés pour les sessions déjà enregistrées)
    heure_debut = models.TimeField(null=True, blank=True)
    heure_fin = models.TimeField(null=True, blank=True)
    duree_heures = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    modalite = models.CharField(max_length=20, choices=Modalite.choices, default=Modalite.PRESENTIEL)
    lieu = models.CharField(max_length=255, blank=True)
    lien_classe_virtuelle = models.CharField(max_length=500, blank=True)
    # SCRUM-271 (RG-E23) : session cofinancée par le FSE+ : emblème « Cofinancé par l'Union européenne » sur les
    # feuilles d'émargement PDF (décision BA du 05/12/2026 : une case sur la session)
    cofinancee_fse = models.BooleanField(default=False)
    nombre_places = models.PositiveIntegerField(null=True, blank=True)
    statut = models.CharField(max_length=10, choices=Statut.choices, default=Statut.PREVUE)
    date_annulation = models.DateTimeField(null=True, blank=True)  # SCRUM-32
    # SCRUM-294 : étape où le brouillon a été enregistré (1 Informations, 2 Formateurs, 3 Apprenants) ; vide sinon
    etape_brouillon = models.PositiveSmallIntegerField(null=True, blank=True)
    formateurs = models.ManyToManyField(Formateur, related_name='sessions', blank=True)
    apprenants = models.ManyToManyField(Apprenant, related_name='sessions', blank=True)
    # SCRUM-267 (RG-E49) : modèle de la feuille d'émargement pour toute la session : par défaut celui des Documents
    # types ; sinon un modèle de feuille de la formation, ou un .docx importé (propre à la session, pas dans la
    # Bibliothèque). Il s'applique aux feuilles pas encore lancées.
    emargement_modele = models.ForeignKey('ModeleFormation', on_delete=models.SET_NULL, null=True, blank=True,
                                          related_name='+')
    emargement_import_nom = models.CharField(max_length=255, blank=True, default='')
    emargement_import_contenu = models.TextField(blank=True, default='')

    objects = SessionsCreees()
    tous = models.Manager()  # SCRUM-294 : brouillons compris

    class Meta:
        ordering = ('date_debut', 'id')

    def __str__(self):
        return f'{self.formation.intitule} : {self.date_debut} → {self.date_fin}'


class Utilisateur(models.Model):
    """Compte du responsable d'un organisme de formation (SCRUM-15 « Créer un compte »).

    `email` est enregistré en minuscules, sans espaces autour : l'unicité ignore les majuscules (RG-CC-02).
    `mot_de_passe` contient uniquement le hash Django, jamais le mot de passe en clair (RG-CC-07)."""

    email = models.EmailField(max_length=254, unique=True)
    mot_de_passe = models.CharField(max_length=128)
    cgu_acceptees_le = models.DateTimeField()
    date_creation = models.DateTimeField(auto_now_add=True)

    class Role(models.TextChoices):
        GESTIONNAIRE = 'GESTIONNAIRE', 'Gestionnaire'
        UTILISATEUR = 'UTILISATEUR', 'Utilisateur'

    # SCRUM-221 : renseignés à l'enregistrement du formulaire de première connexion ;
    # organisme vide tant que ce formulaire n'est pas enregistré (l'application reste alors bloquée sur le formulaire)
    prenom = models.CharField(max_length=100, blank=True, default='')
    nom = models.CharField(max_length=100, blank=True, default='')
    role = models.CharField(max_length=12, choices=Role.choices, default=Role.UTILISATEUR)
    organisme = models.ForeignKey(Organisme, on_delete=models.SET_NULL, null=True, blank=True, related_name='utilisateurs')

    class Meta:
        db_table = 'utilisateur'
        ordering = ('id',)

    def __str__(self):
        return self.email

    @property
    def nom_complet(self):
        """« Prénom Nom » (renseignés au formulaire de première connexion, SCRUM-221) : « Préparée par » des formations."""
        return f'{self.prenom} {self.nom}'.strip()


class FormationHistorique(models.Model):
    """Une ligne par action sur une formation : création (SCRUM-20), modification, archivage, restauration,
    suppression (SCRUM-23). Référence et intitulé sont recopiés : la ligne reste après la suppression de la formation."""

    class Action(models.TextChoices):
        CREATION = 'CREATION', 'Création'
        MODIFICATION = 'MODIFICATION', 'Modification'
        ARCHIVAGE = 'ARCHIVAGE', 'Archivage'
        RESTAURATION = 'RESTAURATION', 'Restauration'
        SUPPRESSION = 'SUPPRESSION', 'Suppression'
        OBJECTIFS = 'OBJECTIFS', 'Objectifs et programme'  # SCRUM-110 (RG-110-10)

    formation = models.ForeignKey(Formation, on_delete=models.SET_NULL, null=True, blank=True, related_name='historique')
    reference = models.CharField(max_length=12)
    intitule = models.CharField(max_length=255)
    # Utilisateur connecté (SCRUM-16) ; vide si personne n'est connecté
    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    action = models.CharField(max_length=12, choices=Action.choices)
    date = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'formation_historique'
        ordering = ('date', 'id')

    def __str__(self):
        return f'{self.reference} : {self.action}'


class TypeModele(models.TextChoices):
    """Modèles de documents proposés (épic Modèles SCRUM-125, RG1 / RG2 ; les modèles prévus plus tard ne sont pas
    ajoutés ici tant qu'ils ne sont pas proposés). Liste fixe : pas de table. L'ordre est celui de l'affichage
    (SCRUM-245). RG-M01 : + le contrat de sous-traitance, à signer (RG-S01) ; la feuille d'émargement reste un
    document type, sans signature électronique (décision BA du 04/12/2026)."""

    PROGRAMME = 'PROGRAMME', 'Programme de la formation'
    CGV = 'CGV', 'Conditions générales de vente'
    REGLEMENT = 'REGLEMENT', 'Règlement intérieur'  # SCRUM-297 : document d'information, sans signature
    CONVENTION = 'CONVENTION', 'Convention de formation'
    CONTRAT = 'CONTRAT', 'Contrat de formation'
    CONVOCATION = 'CONVOCATION', 'Convocation'
    CONTRAT_SOUS_TRAITANCE = 'CONTRAT_SOUS_TRAITANCE', 'Contrat de sous-traitance'
    EMARGEMENT = 'EMARGEMENT', "Feuille d'émargement"
    ATTESTATION = 'ATTESTATION', 'Attestation de fin de formation'
    CERTIFICAT = 'CERTIFICAT', 'Certificat de réalisation'



class ModeleOrigine(models.Model):
    """Modèle d'origine fourni par l'application (RG1) : texte de modeles-origine.json chargé tel quel par
    migration (0011), commun à tous les comptes et jamais modifié (RG3). Variables écrites {{code}}."""

    type = models.CharField(max_length=30, choices=TypeModele.choices, unique=True)
    nom = models.CharField(max_length=100)
    contenu = models.TextField()  # HTML
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = 'modele_origine'
        ordering = ('id',)

    def __str__(self):
        return self.nom


class ModeleGenerique(models.Model):
    """Modèle générique d'un compte, créé à partir du modèle d'origine à la première modification (RG3) ;
    tant qu'il n'existe pas, le compte utilise le modèle d'origine (statut ORIGINE)."""

    class Statut(models.TextChoices):  # RG4
        ORIGINE = 'ORIGINE', "Modèle d'origine"
        PERSONNALISE = 'PERSONNALISE', 'Personnalisé'
        IMPORTE = 'IMPORTE', 'Mon document'

    proprietaire = models.ForeignKey(Utilisateur, on_delete=models.CASCADE, related_name='modeles_generiques')
    type = models.CharField(max_length=30, choices=TypeModele.choices)
    contenu = models.TextField()  # HTML ; aucun contrôle sur le contenu (RG12)
    statut = models.CharField(max_length=12, choices=Statut.choices, default=Statut.PERSONNALISE)
    nom_fichier_importe = models.CharField(max_length=255, null=True, blank=True)
    # SCRUM-249 : réglages de la signature électronique (signature.py) ; null = pas de signature
    signature = models.JSONField(null=True, blank=True)
    date_maj = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'modele_generique'
        constraints = (models.UniqueConstraint(fields=('proprietaire', 'type'), name='modele_generique_compte_type'),)

    def __str__(self):
        return f'{self.type} ({self.statut})'


class ModeleFormation(models.Model):
    """Modèle de la formation (SCRUM-218) : copie d'un modèle générique faite pour une formation, puis indépendante
    (RG17 : les modifications futures du modèle générique ne s'y appliquent pas). RG16 : au plus un par document.
    RG-M30, RG-M31 : un document peut aussi être créé à partir de zéro pour la formation (`origine` CREE) : il a son
    propre `nom` et pas de type de document (`type` vide), donc pas de document type à rétablir."""

    class Origine(models.TextChoices):
        COPIE = 'COPIE', "Copie d'un document type"
        CREE = 'CREE', 'Créé pour la formation'

    formation = models.ForeignKey(Formation, on_delete=models.CASCADE, related_name='modeles')
    # Vide pour un document créé à partir de zéro : la contrainte d'unicité (formation, type) ne joue que pour les copies
    type = models.CharField(max_length=30, choices=TypeModele.choices, null=True, blank=True)
    origine = models.CharField(max_length=5, choices=Origine.choices, default=Origine.COPIE)
    nom = models.CharField(max_length=150, blank=True, default='')
    contenu = models.TextField()  # HTML, variables {{code}} (RG9)
    nom_fichier_importe = models.CharField(max_length=255, null=True, blank=True)
    # SCRUM-249 : signature du document type gardée par la copie (null = pas de signature)
    signature = models.JSONField(null=True, blank=True)
    date_creation = models.DateTimeField(auto_now_add=True)
    date_maj = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'modele_formation'
        # SCRUM-267 (RG-M23) : une copie par document type, sauf la feuille d'émargement (plusieurs modèles nommés,
        # enregistrés comme documents de la formation, origine CREE)
        constraints = (models.UniqueConstraint(fields=('formation', 'type'), condition=models.Q(origine='COPIE'),
                                               name='modele_formation_formation_type'),)

    def __str__(self):
        return f'{self.type} ({self.formation_id})'



class DocumentGenere(models.Model):
    """Document d'une session (SCRUM-220) : contenu rempli et PDF figés à la génération (RG22) ; modifier, rétablir ou
    supprimer le modèle ensuite ne les change pas. Un par apprenant (contrat, convocation, attestation), un par
    entreprise cliente (convention). Contient des données personnelles : servi seulement à l'organisme connecté."""

    class Source(models.TextChoices):  # RG20 : colonne « Modèle utilisé »
        FORMATION = 'FORMATION', 'Modèle de la formation'
        GENERIQUE = 'GENERIQUE', 'Modèle générique'

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='documents')
    type = models.CharField(max_length=30, choices=TypeModele.choices)
    source = models.CharField(max_length=10, choices=Source.choices)
    apprenant = models.ForeignKey(Apprenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='documents')
    entreprise = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True, related_name='documents')
    destinataire = models.CharField(max_length=255)  # nom figé au moment de la génération
    numero = models.CharField(max_length=20, unique=True, null=True, blank=True)  # TYPE-AAAA-NNNN, jamais réutilisé
    contenu = models.TextField()  # HTML rempli, figé
    fichier = models.BinaryField(null=True, blank=True)  # PDF figé (pas de disque permanent sur les serveurs)
    date_generation = models.DateTimeField()

    class Meta:
        db_table = 'document_genere'
        ordering = ('date_generation', 'id')

    def __str__(self):
        return self.numero or f'{self.type} ({self.session_id})'


class Variable(models.Model):
    """Variable d'un modèle de document (SCRUM-214), écrite {{code}} dans le texte (RG9) et remplacée par la
    vraie information à la génération du document. Liste du dictionnaire de données (variables.json)."""

    class Categorie(models.TextChoices):  # RG10 : dans l'ordre d'affichage du panneau Variables
        SESSION = 'Session'
        FORMATION = 'Formation'
        APPRENANT = 'Apprenant'
        CLIENT = 'Client'
        PRIX = 'Prix'
        FIN_DE_FORMATION = 'Fin de formation'
        DOCUMENT = 'Document'
        ORGANISME = 'Organisme'

    code = models.CharField(max_length=60, unique=True)
    libelle = models.CharField(max_length=120)
    categorie = models.CharField(max_length=20, choices=Categorie.choices)
    ordre = models.PositiveSmallIntegerField()  # ordre dans sa catégorie
    exemple = models.CharField(max_length=255, blank=True, default='')  # valeur de l'aperçu (SCRUM-214)

    class Meta:
        db_table = 'variable'

    def __str__(self):
        return self.code


class TypeFormulaire(models.TextChoices):
    """Questionnaires et quiz de la Bibliothèque (SCRUM-235)."""

    QUESTIONNAIRE = 'QUESTIONNAIRE', 'Questionnaire'
    QUIZ = 'QUIZ', 'Quiz'


class FormulaireOrigine(models.Model):
    """Questionnaire d'origine fourni par l'application (RG40) : clé « questionnaires » de questionnaires-et-quiz.json
    chargée telle quelle par migration, commun à tous les organismes et jamais modifié (RG42). `contenu` :
    {introduction, sections: [{titre, questions: [{texte, type, options, obligatoire}]}]}, variables écrites {{code}}."""

    code = models.CharField(max_length=40, unique=True)  # ex. SATISFACTION_CHAUD
    type = models.CharField(max_length=13, choices=TypeFormulaire.choices, default=TypeFormulaire.QUESTIONNAIRE)
    nom = models.CharField(max_length=200)
    contenu = models.JSONField()
    indicateurs = models.CharField(max_length=255, blank=True, default='')  # indicateurs Qualiopi
    version = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = 'formulaire_origine'
        ordering = ('id',)

    def __str__(self):
        return self.nom


class Formulaire(models.Model):
    """Questionnaire ou quiz d'un organisme (SCRUM-235, décision BA du 30/11/2026 : par organisme, pas par compte).
    Version de l'organisme d'un questionnaire fourni (`origine`, créée à son premier enregistrement, RG42), formulaire
    créé ou importé, ou copie propre à une formation (`formation` et `source`, SCRUM-240)."""

    class Statut(models.TextChoices):  # RG44
        ORIGINE = 'ORIGINE', "Modèle d'origine"
        PERSONNALISE = 'PERSONNALISE', 'Personnalisé'
        IMPORTE = 'IMPORTE', 'Mon questionnaire / Mon quiz'
        CREE = 'CREE', 'Créé par vous'

    organisme = models.ForeignKey('Organisme', on_delete=models.CASCADE, related_name='formulaires')
    type = models.CharField(max_length=13, choices=TypeFormulaire.choices)
    origine = models.ForeignKey(FormulaireOrigine, on_delete=models.PROTECT, null=True, blank=True,
                                related_name='versions')
    formation = models.ForeignKey('Formation', on_delete=models.CASCADE, null=True, blank=True,
                                  related_name='formulaires')
    source = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='copies')
    nom = models.CharField(max_length=200)
    statut = models.CharField(max_length=12, choices=Statut.choices)
    contenu = models.JSONField()
    parametres = models.JSONField(null=True, blank=True)  # quiz seulement (RG57)
    nom_fichier_importe = models.CharField(max_length=255, null=True, blank=True)
    version = models.PositiveIntegerField(default=1)  # +1 à chaque enregistrement
    date_maj = models.DateTimeField(auto_now=True)
    maj_par = models.ForeignKey('Utilisateur', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        db_table = 'formulaire'
        ordering = ('id',)
        constraints = (
            # Une seule version de l'organisme par questionnaire fourni (hors copies de formation)
            models.UniqueConstraint(fields=('organisme', 'origine'), condition=models.Q(formation__isnull=True),
                                    name='formulaire_une_version_par_origine'),
            # SCRUM-240 (RG16, RG59) : une formation a au maximum une copie de chaque formulaire de la Bibliothèque :
            # d'un questionnaire fourni (par son modèle d'origine) ou d'un formulaire créé ou importé (par sa source)
            models.UniqueConstraint(fields=('formation', 'origine'),
                                    condition=models.Q(formation__isnull=False, origine__isnull=False),
                                    name='formulaire_une_copie_par_origine'),
            models.UniqueConstraint(fields=('formation', 'source'),
                                    condition=models.Q(formation__isnull=False, source__isnull=False),
                                    name='formulaire_une_copie_par_source'),
        )

    def __str__(self):
        return self.nom


def reference_est_quiz(reference):
    """SCRUM-278 : vrai si la référence d'un élément d'envoi « QUESTIONNAIRE » désigne un quiz (« origine-CODE » d'un
    formulaire fourni ou identifiant d'un formulaire de la Bibliothèque) ; faux s'il n'existe plus."""
    reference = str(reference)
    if reference.startswith('origine-'):
        return FormulaireOrigine.objects.filter(code=reference.removeprefix('origine-'), type=TypeFormulaire.QUIZ).exists()
    return reference.isdigit() and Formulaire.objects.filter(pk=int(reference), type=TypeFormulaire.QUIZ).exists()


class Envoi(models.Model):
    """SCRUM-170 : envoi programmé depuis l'onglet Documents d'une session : quoi (éléments), à qui (destinataires),
    quand (date et heure) et comment (mode). Visible seulement par le centre de la session."""

    class Mode(models.TextChoices):
        AUTOMATIQUE = 'AUTOMATIQUE', 'Automatique'
        RAPPEL = 'RAPPEL', 'Me le rappeler'

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='envois')
    date_envoi = models.DateField()
    heure_envoi = models.TimeField()
    mode = models.CharField(max_length=12, choices=Mode.choices)
    date_creation = models.DateTimeField(auto_now_add=True)
    cree_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    # SCRUM-203 : moment où la date et l'heure actuelles ont été choisies (vide : date de création) ; programmé à moins
    # d'un jour, l'envoi « Me le rappeler » n'a pas de notification la veille
    date_programmation = models.DateTimeField(null=True, blank=True)

    class Statut(models.TextChoices):  # SCRUM-175
        PROGRAMME = 'PROGRAMME', 'Programmé'
        ENVOYE = 'ENVOYE', 'Envoyé'
        NON_ENVOYE = 'NON_ENVOYE', 'Non envoyé'  # décision BA : raison affichée, modifiable pour reprogrammer
        ANNULE = 'ANNULE', 'Annulé'  # SCRUM-32 : session annulée, ne part jamais

    statut = models.CharField(max_length=10, choices=Statut.choices, default=Statut.PROGRAMME)
    date_envoi_reelle = models.DateTimeField(null=True, blank=True)  # SCRUM-175 : départ réel (ou tentative)
    motif_non_envoi = models.CharField(max_length=255, blank=True, default='')

    # SCRUM-202 : envoi créé depuis le plan type. Le fichier ou le questionnaire est facultatif : sans élément, l'envoi
    # attend son fichier (« Document à ajouter » / « Questionnaire à choisir » selon `attente`) et ne part pas.
    # `nom_plan` : nom de la ligne du plan (« Convention de formation »), affiché tant qu'il n'y a pas d'élément.
    # `categories_plan` : destinataires de la ligne (« ENTREPRISE,APPRENANT » ; PARTICULIER = apprenant sans entreprise).
    # `motif_blocage` : « Bloqué » tant qu'aucun destinataire de la ligne n'existe dans la session (ne part pas, se
    # débloque tout seul). Date et heure conseillées gardées à côté de la date et de l'heure d'envoi.
    class Attente(models.TextChoices):
        DOCUMENT = 'DOCUMENT', 'Document à ajouter'
        QUESTIONNAIRE = 'QUESTIONNAIRE', 'Questionnaire à choisir'

    code_plan = models.CharField(max_length=30, blank=True, default='')
    nom_plan = models.CharField(max_length=100, blank=True, default='')
    attente = models.CharField(max_length=13, choices=Attente.choices, blank=True, default='')
    categories_plan = models.CharField(max_length=40, blank=True, default='')
    motif_blocage = models.CharField(max_length=100, blank=True, default='')
    date_conseillee = models.DateField(null=True, blank=True)
    heure_conseillee = models.TimeField(null=True, blank=True)
    # SCRUM-198 : date choisie par le gestionnaire (date changée dans la fenêtre du plan type, avec le crayon, dans la
    # fenêtre ou l'alerte de décalage, ou envoi créé à la main) ; un report automatique ne compte pas comme un choix
    date_choisie = models.BooleanField(default=False)
    # SCRUM-202 : reporté par l'application au lendemain 09:00 parce que sa date conseillée était passée (création du
    # plan type ou déblocage) : mention « Date conseillée dépassée » ; effacé à tout autre changement de date et au départ
    reporte_lendemain = models.BooleanField(default=False)
    # SCRUM-32 : e-mail « Annulation de la session » (case « Prévenir par e-mail »), gardé dans l'historique des envois
    annulation_session = models.BooleanField(default=False)
    # SCRUM-199 : envoi à part créé pour un seul apprenant (date changée pour lui) ; un apprenant inscrit ensuite n'y est
    # jamais ajouté (il l'est à l'envoi d'origine)
    a_part = models.BooleanField(default=False)
    # envoi d'où vient l'envoi à part : un nouveau changement de date pour lui met à jour son envoi à part
    origine = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='envois_a_part')

    class Meta:
        db_table = 'envoi'
        ordering = ('date_envoi', 'heure_envoi', 'id')


class EnvoiElement(models.Model):
    """SCRUM-170 : un document type ou un questionnaire de la Bibliothèque d'un envoi. `reference` : type du document
    (« CONVOCATION ») ou identifiant du questionnaire (« origine-CODE » ou numéro) ; `nom` : nom au moment de la
    programmation."""

    class Type(models.TextChoices):
        DOCUMENT = 'DOCUMENT', 'Document'
        QUESTIONNAIRE = 'QUESTIONNAIRE', 'Questionnaire'
        FICHIER = 'FICHIER', 'Fichier importé'  # SCRUM-205 : `reference` = identifiant du fichier
        FACTURE = 'FACTURE', 'Facture'  # SCRUM-290 : `reference` = identifiant de la facture envoyée

    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, related_name='elements')
    type = models.CharField(max_length=13, choices=Type.choices)
    reference = models.CharField(max_length=40)
    nom = models.CharField(max_length=255)
    ordre = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = 'envoi_element'
        ordering = ('ordre', 'id')


class EnvoiDestinataire(models.Model):
    """SCRUM-170 : destinataire d'un envoi (entreprise cliente, apprenant ou formateur de la session), avec son nom et son
    adresse e-mail au moment de la programmation (données personnelles : jamais dans les logs)."""

    class Categorie(models.TextChoices):
        ENTREPRISE = 'ENTREPRISE', 'Entreprise'
        APPRENANT = 'APPRENANT', 'Apprenant'
        FORMATEUR = 'FORMATEUR', 'Formateur'

    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, related_name='destinataires')
    categorie = models.CharField(max_length=10, choices=Categorie.choices)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    formateur = models.ForeignKey(Formateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    nom = models.CharField(max_length=255)
    email = models.EmailField(max_length=254)
    # SCRUM-174 : entreprise, nom de l'interlocuteur dont l'adresse est utilisée (figé à la programmation ; vide si
    # l'adresse générale de l'entreprise est utilisée, et pour les envois programmés avant, décision BA)
    interlocuteur = models.CharField(max_length=255, blank=True, default='')
    date_envoi = models.DateTimeField(null=True, blank=True)  # SCRUM-174 : départ de son e-mail

    # SCRUM-208 : résultat de son e-mail (vide : pas encore parti, ou parti avant la SCRUM-208 = envoyé) et motif d'un
    # échec (« Aucune adresse e-mail », « Adresse introuvable »…)
    class Statut(models.TextChoices):
        ENVOYE = 'ENVOYE', 'Envoyé'
        ECHEC = 'ECHEC', 'Échec'
        # SCRUM-199 : apprenant ajouté en cours de route (ou son entreprise) à un envoi créé à la main déjà parti : rien
        # ne part, rappel « À envoyer vous-même » jusqu'à « Envoyer » dans la fenêtre Destinataires
        A_ENVOYER = 'A_ENVOYER', 'À envoyer vous-même'

    statut = models.CharField(max_length=9, choices=Statut.choices, blank=True, default='')
    motif_echec = models.CharField(max_length=255, blank=True, default='')
    # SCRUM-199 : destinataire ajouté pour un apprenant inscrit en cours de route (« Aussi envoyé à … le JJ/MM » sur un
    # envoi déjà parti)
    ajoute_apres = models.BooleanField(default=False)

    class Meta:
        db_table = 'envoi_destinataire'
        ordering = ('id',)



class DocumentEnvoye(models.Model):
    """SCRUM-175 : PDF personnalisé tel qu'il est parti dans l'e-mail d'un destinataire, conservé pour le rouvrir à
    l'identique (SCRUM-174). Jamais dans la liste des documents générés de la session (décision BA). Contient des
    données personnelles : servi seulement au centre de la session. Les fichiers importés sont déjà conservés tels
    quels avec leur envoi (FichierImporte)."""

    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, related_name='documents_envoyes')
    destinataire = models.ForeignKey(EnvoiDestinataire, on_delete=models.CASCADE, related_name='+')
    element = models.ForeignKey(EnvoiElement, on_delete=models.CASCADE, related_name='+')
    nom = models.CharField(max_length=255)  # nom de la pièce jointe dans l'e-mail
    fichier = models.BinaryField()  # PDF exact envoyé
    date_envoi = models.DateTimeField()

    class Meta:
        db_table = 'document_envoye'
        ordering = ('id',)
        constraints = (models.UniqueConstraint(fields=('destinataire', 'element'),
                                               name='document_envoye_un_par_destinataire'),)

    def __str__(self):
        return f'{self.nom} ({self.envoi_id})'

class FichierImporte(models.Model):
    """SCRUM-205 : fichier de l'ordinateur importé pour un envoi (PDF, Word, JPG, PNG, 10 Mo au plus), envoyé tel quel.
    Enregistré en base dès son choix dans le panneau (`envoi` vide), puis rattaché à l'envoi au clic sur « Programmer » ;
    jamais dans la Bibliothèque. Visible seulement par son centre. Supprimé avec son envoi."""

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='+')
    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, null=True, blank=True, related_name='fichiers')
    nom = models.CharField(max_length=255)
    format = models.CharField(max_length=10)  # extension, en minuscules : pdf, jpg, jpeg, png, doc, docx
    taille = models.PositiveIntegerField()  # en octets
    contenu = models.BinaryField()
    date_import = models.DateTimeField(auto_now_add=True)
    importe_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        db_table = 'fichier_importe'
        ordering = ('date_import', 'id')

    def __str__(self):
        return self.nom


class ReponseQuestionnaire(models.Model):
    """SCRUM-204 : réponses d'un destinataire à un questionnaire d'un envoi, depuis son lien personnel (sans compte).
    Une seule réponse par destinataire et questionnaire, jamais modifiée. `questionnaire` : le questionnaire tel qu'il a
    été affiché (nom et contenu, variables remplacées), figé : il ne change pas si le modèle est modifié ensuite.
    `reponses` : {"<partie>-<question>": valeur} (données personnelles possibles : jamais dans les logs).
    SCRUM-277 : pour un quiz, résultat calculé à l'envoi (quiz.py) : score et total des points notés automatiquement,
    pourcentage et palier ; vides pour un questionnaire."""

    class Palier(models.TextChoices):
        ACQUIS = 'ACQUIS', 'Acquis'
        EN_COURS = 'EN_COURS', 'En cours d’acquisition'
        NON_ACQUIS = 'NON_ACQUIS', 'Non acquis'

    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, related_name='reponses')
    destinataire = models.ForeignKey(EnvoiDestinataire, on_delete=models.CASCADE, related_name='reponses')
    element = models.ForeignKey(EnvoiElement, on_delete=models.CASCADE, related_name='reponses')
    questionnaire = models.JSONField()
    reponses = models.JSONField()
    date_reception = models.DateTimeField(auto_now_add=True)
    score = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)  # SCRUM-277
    total = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    pourcentage = models.PositiveSmallIntegerField(null=True, blank=True)
    palier = models.CharField(max_length=10, choices=Palier.choices, blank=True, default='')

    class Meta:
        db_table = 'reponse_questionnaire'
        ordering = ('date_reception', 'id')
        constraints = (
            models.UniqueConstraint(fields=('destinataire', 'element'), name='reponse_une_par_destinataire'),
        )


class Notification(models.Model):
    """SCRUM-203 : notification de la cloche pour l'utilisateur qui a créé un envoi « Me le rappeler » : la veille à la
    même heure (VEILLE) et une heure avant (HEURE_AVANT). SCRUM-208 : échec d'envoi (ECHEC), échéance = départ. `echeance` : date et heure de l'envoi rappelé (une seule
    notification par envoi, type et échéance) ; texte figé à l'arrivée."""

    class Type(models.TextChoices):
        VEILLE = 'VEILLE', 'La veille'
        HEURE_AVANT = 'HEURE_AVANT', 'Une heure avant'
        ECHEC = 'ECHEC', 'Échec d’envoi'  # SCRUM-208
        # SCRUM-273 (RG-E30) : alertes d'émargement au gestionnaire
        PAS_OUVERTE = 'PAS_OUVERTE', 'Demi-journée pas ouverte'
        CLOTURE_AUTO = 'CLOTURE_AUTO', 'Clôture automatique'
        ABSENCES = 'ABSENCES', 'Seuil d’absences atteint'

    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.CASCADE, related_name='notifications')
    # Notification d'un envoi (SCRUM-203, 208), ou SCRUM-273 : d'une feuille d'émargement (alerte) ; l'un ou l'autre
    envoi = models.ForeignKey(Envoi, on_delete=models.CASCADE, related_name='notifications', null=True, blank=True)
    feuille = models.ForeignKey('FeuilleEmargement', on_delete=models.CASCADE, related_name='notifications', null=True,
                                blank=True)
    type = models.CharField(max_length=12, choices=Type.choices)
    echeance = models.DateTimeField()
    texte = models.CharField(max_length=500)
    date = models.DateTimeField()
    lue = models.BooleanField(default=False)
    # SCRUM-273 : une alerte d'émargement n'est créée qu'une fois par compte (« pas-ouverte:<feuille> »,
    # « cloture-auto:<feuille> », « absences:<session>:<apprenant>:<seuil> ») ; vide pour les notifications d'envoi
    cle = models.CharField(max_length=120, blank=True, default='')

    class Meta:
        db_table = 'notification'
        ordering = ('-date', '-id')
        constraints = (models.UniqueConstraint(fields=('envoi', 'type', 'echeance'), name='notification_unique'),
                       models.UniqueConstraint(fields=('utilisateur', 'cle'), condition=~models.Q(cle=''),
                                               name='notification_alerte_unique'))


class DemandeSignature(models.Model):
    """SCRUM-262 : un exemplaire envoyé en signature avec Yousign (RG-S02 : lié à une session et à une personne).
    Une ligne par exemplaire, rempli avec les informations de sa personne (RG-S06) ; pour un document signé par
    l'organisme seul, tous les exemplaires de l'envoi sont dans la même demande Yousign (RG-S17, même `yousign_id`).
    `reference` : type du document type, ou « formation-<n°> » pour un document créé pour la formation (comme les
    envois). `personne` : « apprenant-<id> », « entreprise-<id> » ou « formateur-<id> », pour la règle « une seule
    demande active par personne, document et session » (RG-S05), d'où que parte l'envoi. Le PDF envoyé est gardé ;
    jamais de lien de signature enregistré ni journalisé (RG-S37)."""

    class Statut(models.TextChoices):  # RG-S21
        EN_ATTENTE = 'EN_ATTENTE', 'En attente'
        OUVERTE = 'OUVERTE', 'Ouverte'
        A_SIGNER_PAR_VOUS = 'A_SIGNER_PAR_VOUS', 'À signer par vous'
        SIGNEE = 'SIGNEE', 'Signée'
        REFUSEE = 'REFUSEE', 'Refusée'
        EXPIREE = 'EXPIREE', 'Expirée'
        ANNULEE = STATUT_ANNULEE

    ACTIFS = (Statut.EN_ATTENTE, Statut.OUVERTE, Statut.A_SIGNER_PAR_VOUS, Statut.SIGNEE)  # RG-S05

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='demandes_signature')
    reference = models.CharField(max_length=40)
    nom_document = models.CharField(max_length=150)
    version = models.CharField(max_length=40)  # RG-S03 : « Modèle d'origine », « Personnalisé »…
    personne = models.CharField(max_length=40)
    destinataire = models.CharField(max_length=255)  # nom figé au moment de l'envoi
    apprenant = models.ForeignKey(Apprenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    entreprise = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    formateur = models.ForeignKey(Formateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    statut = models.CharField(max_length=20, choices=Statut.choices)
    reglages = models.JSONField()  # signataires, ordre, vérification, expiration, relance de cet envoi (RG-S18)
    yousign_id = models.CharField(max_length=64)
    fichier = models.BinaryField()  # PDF envoyé (données personnelles : servi seulement à l'organisme)
    envoye_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    date_envoi = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'demande_signature'
        ordering = ('date_envoi', 'id')
        constraints = (
            models.UniqueConstraint(fields=('session', 'reference', 'personne'),
                                    condition=models.Q(statut__in=('EN_ATTENTE', 'OUVERTE', 'A_SIGNER_PAR_VOUS', 'SIGNEE')),
                                    name='demande_signature_une_active'),
        )

    def __str__(self):
        return f'{self.reference} ({self.statut})'


class FeuilleEmargement(models.Model):
    """SCRUM-263 (RG-E02) : feuille d'émargement d'une demi-journée (matin ou après-midi), créée à partir des dates de
    la session (emargement.py). Un seul formateur par feuille (RG-E03). « En cours » (ouverte) et « Clôturée » sont
    enregistrés ; « À venir », « À lancer » et « Non émargée » se déduisent de l'heure (RG-E15). SCRUM-265 (RG-E06) :
    l'ouverture garde la signature du formateur (image PNG) et d'où elle a été faite (lien du formateur, ou écran
    formateur ouvert depuis le compte d'un gestionnaire, RG-E04)."""

    class Periode(models.TextChoices):
        MATIN = 'MATIN', 'Matin'
        APRES_MIDI = 'APRES_MIDI', 'Après-midi'

    class Ouverture(models.TextChoices):
        LIEN = 'LIEN', 'Lien du formateur'
        COMPTE = 'COMPTE', 'Compte du gestionnaire'

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='feuilles_emargement')
    date = models.DateField()
    periode = models.CharField(max_length=10, choices=Periode.choices)
    heure_debut = models.TimeField()
    heure_fin = models.TimeField()
    modalite = models.CharField(max_length=20, choices=Session.Modalite.choices)
    lieu = models.CharField(max_length=255, blank=True, default='')
    lien_classe_virtuelle = models.CharField(max_length=500, blank=True, default='')
    formateur = models.ForeignKey(Formateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    ouverte_le = models.DateTimeField(null=True, blank=True)
    signature_formateur = models.TextField(blank=True, default='')  # image PNG (data URL) : preuve d'ouverture
    ouverture = models.CharField(max_length=10, choices=Ouverture.choices, blank=True, default='')
    ouverte_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    cloturee_le = models.DateTimeField(null=True, blank=True)
    # SCRUM-266 (RG-E44) : apprenants inscrits à la session mais retirés de cette feuille (la feuille montre les inscrits,
    # moins ceux-là) ; (RG-E48) formateur changé pour cette seule demi-journée : la mise à jour automatique n'y touche plus
    apprenants_retires = models.ManyToManyField(Apprenant, blank=True, related_name='+')
    formateur_remplacant = models.BooleanField(default=False)
    # SCRUM-267 (RG-E49, RG-E23) : modèle de la feuille au lancement (nom et contenu) ; le PDF de clôture l'utilisera,
    # même si le modèle de la session change ensuite
    modele_nom = models.CharField(max_length=255, blank=True, default='')
    modele_contenu = models.TextField(blank=True, default='')
    # SCRUM-267 (RG-E50) : horaires et lieu changés pour cette seule demi-journée : la mise à jour automatique (session,
    # horaires des Paramètres) n'y touche plus
    horaires_modifies = models.BooleanField(default=False)
    # SCRUM-271 (RG-E19, RG-E20) : clôture par le formateur ou le gestionnaire (cloturee_par : compte, vide pour le lien
    # du formateur), ou automatique 30 minutes après l'heure de fin ; (RG-E21) commentaire du gestionnaire sur une
    # feuille non émargée, seule action possible
    cloture_auto = models.BooleanField(default=False)
    cloturee_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    commentaire = models.TextField(blank=True, default='')
    commentaire_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    commentaire_le = models.DateTimeField(null=True, blank=True)
    # SCRUM-271 (2/2, RG-E23, RG-E24) : feuille PDF et fichier de preuves (PDF), produits une seule fois à la clôture
    # et jamais régénérés ; données personnelles : servis seulement au gestionnaire ; conservés avec la feuille
    pdf = models.BinaryField(null=True, blank=True)
    pdf_le = models.DateTimeField(null=True, blank=True)
    preuves = models.BinaryField(null=True, blank=True)
    preuves_le = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'feuille_emargement'
        ordering = ('date', '-periode', 'id')  # le matin (MATIN) avant l'après-midi (APRES_MIDI)
        constraints = (models.UniqueConstraint(fields=('session', 'date', 'periode'), name='feuille_une_par_demi_journee'),)

    def __str__(self):
        return f'{self.date} {self.periode}'

    @property
    def lancee(self):
        return self.ouverte_le is not None


class ModificationEmargement(models.Model):
    """SCRUM-266 (RG-E44, RG-E45, RG-E48) : suivi de chaque modification d'une feuille d'émargement (qui, quand).
    Aucune donnée personnelle copiée : seulement les liens vers les fiches."""

    class Action(models.TextChoices):
        RETRAIT = 'RETRAIT', 'Retiré de la feuille'
        AJOUT = 'AJOUT', 'Remis sur la feuille'
        INSCRIPTION = 'INSCRIPTION', 'Inscrit à la session et ajouté à la feuille'
        CREATION = 'CREATION', 'Créé, inscrit à la session et ajouté à la feuille'
        FORMATEUR = 'FORMATEUR', 'Formateur changé pour cette demi-journée'
        MODELE = 'MODELE', 'Modèle de la feuille changé pour la session'
        HORAIRES = 'HORAIRES', 'Horaires ou lieu modifiés pour cette demi-journée'
        DEPART = 'DEPART', 'Départ indiqué'  # SCRUM-270 (RG-E17)
        SANS_DEPART = 'SANS_DEPART', 'Départ retiré'
        CLOTURE = 'CLOTURE', 'Demi-journée clôturée'  # SCRUM-271 (RG-E19, RG-E20)

    feuille = models.ForeignKey(FeuilleEmargement, on_delete=models.CASCADE, related_name='modifications')
    action = models.CharField(max_length=12, choices=Action.choices)
    apprenant = models.ForeignKey(Apprenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    formateur = models.ForeignKey(Formateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    le = models.DateTimeField(auto_now_add=True)
    precision = models.CharField(max_length=255, blank=True, default='')  # SCRUM-267 : nom du modèle choisi

    class Meta:
        db_table = 'modification_emargement'
        ordering = ('le', 'id')

    def __str__(self):
        return f'{self.action} ({self.feuille_id})'


class CodeIdentification(models.Model):
    """SCRUM-268 (RG-E09) : code à 6 chiffres envoyé à l'e-mail de l'apprenant pour s'identifier sur son téléphone,
    valable 10 minutes, 3 essais. Seule l'empreinte du code est gardée (jamais le code)."""

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='+')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.CASCADE, related_name='+')
    empreinte = models.CharField(max_length=128)
    cree_le = models.DateTimeField()
    essais = models.PositiveSmallIntegerField(default=0)
    utilise = models.BooleanField(default=False)  # bon code saisi, ou remplacé par un code plus récent

    class Meta:
        db_table = 'code_identification'
        ordering = ('cree_le', 'id')

    def __str__(self):
        return f'Code {self.pk}'


class TelephoneReconnu(models.Model):
    """SCRUM-268 (RG-E10) : téléphone reconnu pour un apprenant jusqu'à la fin de la session. Le téléphone garde un
    numéro tiré au hasard dans un cookie sécurisé ; ici, seulement son empreinte. Un apprenant = un téléphone par
    session (décision BA du 05/12/2026 : le dernier identifié remplace l'ancien)."""

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='+')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.CASCADE, related_name='+')
    empreinte = models.CharField(max_length=64, unique=True)
    cree_le = models.DateTimeField()

    class Meta:
        db_table = 'telephone_reconnu'
        constraints = (models.UniqueConstraint(fields=('session', 'apprenant'), name='un_telephone_par_apprenant'),)

    def __str__(self):
        return f'Téléphone {self.pk}'


class SignatureApprenant(models.Model):
    """SCRUM-268 (RG-E11, RG-E12, RG-E24) : signature de présence d'un apprenant pour une demi-journée, une seule fois,
    avec ses preuves : heure du serveur, mode, appareil (système et navigateur), adresse IP."""

    class Mode(models.TextChoices):
        QR = 'QR', 'QR code'
        LIEN = 'LIEN', 'Lien personnel'

    feuille = models.ForeignKey(FeuilleEmargement, on_delete=models.CASCADE, related_name='signatures')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.CASCADE, related_name='+')
    signature = models.TextField()  # image PNG (data URL)
    signee_le = models.DateTimeField()
    mode = models.CharField(max_length=4, choices=Mode.choices)
    appareil = models.CharField(max_length=120, blank=True, default='')  # « iOS 17.2 · Safari »
    navigateur_brut = models.CharField(max_length=500, blank=True, default='')  # texte envoyé par le navigateur
    adresse_ip = models.GenericIPAddressField(null=True, blank=True)
    # SCRUM-270 (RG-E16) : retard décidé à la signature avec le seuil des Paramètres d'alors (décision BA du
    # 05/12/2026 : changer le seuil ensuite ne modifie pas les signatures faites) ; (RG-E17) heure de départ anticipé
    en_retard = models.BooleanField(default=False)
    depart = models.TimeField(null=True, blank=True)

    class Meta:
        db_table = 'signature_apprenant'
        ordering = ('signee_le', 'id')
        constraints = (models.UniqueConstraint(fields=('feuille', 'apprenant'), name='une_signature_par_demi_journee'),)

    def __str__(self):
        return f'Signature {self.pk}'


class LienEmargement(models.Model):
    """SCRUM-269 (RG-E13, RG-E14, RG-E41) : lien personnel envoyé à un apprenant pour une demi-journée (le lien
    lui-même n'est jamais gardé : il est signé et vérifié avec EMARGEMENT_CLE_LIENS). Sert à afficher « lien envoyé »
    et à n'envoyer qu'un seul rappel automatique par apprenant et par feuille."""

    class Motif(models.TextChoices):
        MANUEL = 'MANUEL', 'Envoyé par le formateur ou le gestionnaire'
        RAPPEL = 'RAPPEL', 'Rappel automatique'
        DISTANCE = 'DISTANCE', 'Demi-journée à distance'

    feuille = models.ForeignKey(FeuilleEmargement, on_delete=models.CASCADE, related_name='liens')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.CASCADE, related_name='+')
    envoye_le = models.DateTimeField()
    motif = models.CharField(max_length=10, choices=Motif.choices)

    class Meta:
        db_table = 'lien_emargement'
        ordering = ('envoye_le', 'id')
        constraints = (models.UniqueConstraint(fields=('feuille', 'apprenant'), condition=models.Q(motif='RAPPEL'),
                                               name='un_rappel_par_apprenant_et_feuille'),)

    def __str__(self):
        return f'Lien {self.pk}'


class Facture(models.Model):
    """SCRUM-287 : facture d'une session (onglet Facturation). Le client est figé à la création (nom, adresse, SIREN) ;
    le numéro FAC-AAAA-NNNN est attribué à l'envoi (SCRUM-290). « Payée en partie », « payée » et « en retard » ne sont
    pas stockés : ils se calculent à partir des paiements et de l'échéance (facturation.py)."""

    class TypeClient(models.TextChoices):
        ENTREPRISE = 'ENTREPRISE', 'Entreprise'
        PARTICULIER = 'PARTICULIER', 'Particulier'
        OPCO = 'OPCO', 'OPCO'
        FRANCE_TRAVAIL = 'FRANCE_TRAVAIL', 'France Travail'
        CPF = 'CPF', 'CPF'

    class Statut(models.TextChoices):
        CREEE = 'CREEE', 'Créée'
        ENVOYEE = 'ENVOYEE', 'Envoyée'
        ANNULEE = STATUT_ANNULEE

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='factures')
    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='factures')
    type_client = models.CharField(max_length=20, choices=TypeClient.choices)
    entreprise = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    client_nom = models.CharField(max_length=255)
    client_adresse = models.CharField(max_length=500, blank=True, default='')
    client_siren = models.CharField(max_length=9, blank=True, default='')
    numero = models.CharField(max_length=20, blank=True, default='')  # vide tant que la facture n'est pas envoyée
    statut = models.CharField(max_length=10, choices=Statut.choices, default=Statut.CREEE)
    date_creation = models.DateTimeField(auto_now_add=True)
    date_envoi = models.DateField(null=True, blank=True)
    date_echeance = models.DateField(null=True, blank=True)
    date_relance = models.DateField(null=True, blank=True)
    total_ht = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    total_tva = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    total_ttc = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # SCRUM-288 : valeurs saisies dans la fenêtre « Nouvelle facture », figées dans la facture
    numero_convention = models.CharField(max_length=30, blank=True, default='')
    financeur = models.CharField(max_length=100, blank=True, default='')
    date_debut_formation = models.DateField(null=True, blank=True)
    date_fin_formation = models.DateField(null=True, blank=True)
    duree_prevue_heures = models.DecimalField(max_digits=7, decimal_places=2, default=0)
    prix_unitaire_ht = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    delai_paiement = models.CharField(max_length=10, choices=Organisme.DelaiPaiement.choices,
                                      default=Organisme.DelaiPaiement.TRENTE_JOURS)
    cree_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    # SCRUM-289 : PDF figé à l'envoi (SCRUM-290) ; vide tant que la facture est un brouillon (généré à la demande)
    fichier_pdf = models.BinaryField(null=True, blank=True)

    # SCRUM-301 : subrogation : l'OPCO paie l'organisme à la place de l'entreprise (facture à l'OPCO « pour le compte de »
    # l'entreprise) ; s'il ne prend en charge qu'une partie, une 2e facture à l'entreprise (reste à charge), liée
    class ModeEnvoi(models.TextChoices):
        EMAIL = 'EMAIL', 'E-mail'
        DEPOT_PORTAIL = 'DEPOT_PORTAIL', 'Dépôt sur le portail de l’OPCO'
        CHORUS_PRO = 'CHORUS_PRO', 'Dépôt sur Chorus Pro'  # SCRUM-291 : France Travail
        EDOF = 'EDOF', 'Déclaration sur EDOF'  # SCRUM-291 : CPF

    subrogation = models.BooleanField(default=False)
    pour_le_compte_de = models.ForeignKey(Entreprise, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    facture_liee = models.ForeignKey('self', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    reste_a_charge = models.BooleanField(default=False)
    mode_envoi = models.CharField(max_length=15, choices=ModeEnvoi.choices, default=ModeEnvoi.EMAIL)
    numero_depot = models.CharField(max_length=100, blank=True, default='')
    # SCRUM-291 : particulier financé par France Travail (n° d'engagement) ou par le CPF (n° de dossier)
    numero_engagement = models.CharField(max_length=50, blank=True, default='')
    numero_dossier_cpf = models.CharField(max_length=50, blank=True, default='')

    class Meta:
        db_table = 'facture'
        ordering = ('-date_creation', '-id')
        constraints = (models.UniqueConstraint(fields=('organisme', 'numero'), condition=~models.Q(numero=''),
                                               name='un_numero_de_facture_par_organisme'),)

    def __str__(self):
        return self.numero or f'Facture {self.pk}'


class LigneFacture(models.Model):
    """SCRUM-287 : un apprenant facturé (heures prévues et réalisées, n° de dossier OPCO, montant HT)."""

    facture = models.ForeignKey(Facture, on_delete=models.CASCADE, related_name='lignes')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.PROTECT, related_name='lignes_facture')
    heures_prevues = models.DecimalField(max_digits=7, decimal_places=2, default=0)
    heures_realisees = models.DecimalField(max_digits=7, decimal_places=2, default=0)
    numero_dossier_opco = models.CharField(max_length=100, blank=True, default='')
    montant_ht = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # SCRUM-288 : valeurs proposées par le logiciel (heures suivies de l'émargement, prix par apprenant)
    heures_calculees = models.DecimalField(max_digits=7, decimal_places=2, default=0)
    montant_calcule = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    # SCRUM-301 : montant complet du salarié avant le partage entre l'OPCO et l'entreprise (« sur X € »)
    montant_total_ht = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)

    class Meta:
        db_table = 'ligne_facture'
        ordering = ('id',)

    def __str__(self):
        return f'Ligne {self.pk}'


class Paiement(models.Model):
    """SCRUM-287 : un paiement reçu pour une facture (saisi par l'encaissement, SCRUM-292)."""

    class Moyen(models.TextChoices):
        VIREMENT = 'VIREMENT', 'Virement'
        CHEQUE = 'CHEQUE', 'Chèque'
        CARTE = 'CARTE', 'Carte bancaire'
        CPF = 'CPF', 'CPF (Caisse des Dépôts)'
        FRANCE_TRAVAIL = 'FRANCE_TRAVAIL', 'France Travail'
        OPCO = 'OPCO', 'OPCO'
        ESPECES = 'ESPECES', 'Espèces'

    facture = models.ForeignKey(Facture, on_delete=models.CASCADE, related_name='paiements')
    montant = models.DecimalField(max_digits=10, decimal_places=2)
    date = models.DateField()
    moyen = models.CharField(max_length=20, choices=Moyen.choices)
    reference = models.CharField(max_length=100, blank=True, default='')
    # SCRUM-292 : qui a enregistré le paiement
    enregistre_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        db_table = 'paiement'
        ordering = ('date', 'id')

    def __str__(self):
        return f'Paiement {self.pk}'


class DossierOpco(models.Model):
    """SCRUM-288 : n° de dossier OPCO d'un salarié pour une session (saisi dans « Nouvelle facture », affiché dans
    l'onglet Apprenants)."""

    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='dossiers_opco')
    apprenant = models.ForeignKey(Apprenant, on_delete=models.CASCADE, related_name='dossiers_opco')
    numero = models.CharField(max_length=100)

    class Meta:
        db_table = 'dossier_opco'
        constraints = (models.UniqueConstraint(fields=('session', 'apprenant'), name='un_dossier_opco_par_apprenant_et_session'),)

    def __str__(self):
        return self.numero


class ModificationFacture(models.Model):
    """SCRUM-288 : heures ou montant d'une ligne saisis différents du calcul (qui, quand, ancienne et nouvelle valeur)."""

    class Champ(models.TextChoices):
        HEURES = 'HEURES', 'Heures réalisées'
        MONTANT = 'MONTANT', 'Montant HT'

    ligne = models.ForeignKey(LigneFacture, on_delete=models.CASCADE, related_name='modifications')
    champ = models.CharField(max_length=10, choices=Champ.choices)
    ancienne_valeur = models.DecimalField(max_digits=10, decimal_places=2)
    nouvelle_valeur = models.DecimalField(max_digits=10, decimal_places=2)
    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    date = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'modification_facture'
        ordering = ('date', 'id')

    def __str__(self):
        return f'Modification {self.pk}'


class Avoir(models.Model):
    """SCRUM-293 : avoir qui annule une facture envoyée (une facture envoyée ne se supprime jamais) : même montant, n°
    AV-AAAA-NNNN (sans trou, par organisme et par année), PDF figé et envoyé au client."""

    class Motif(models.TextChoices):
        ERREUR = 'ERREUR', 'Erreur sur la facture'
        CHANGEMENT_PAYEUR = 'CHANGEMENT_PAYEUR', 'Changement de payeur'
        FORMATION_ANNULEE = 'FORMATION_ANNULEE', 'Formation annulée'

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='avoirs')
    facture = models.OneToOneField(Facture, on_delete=models.CASCADE, related_name='avoir')
    numero = models.CharField(max_length=20)
    date = models.DateField()
    motif = models.CharField(max_length=20, choices=Motif.choices)
    total_ht = models.DecimalField(max_digits=10, decimal_places=2)
    total_tva = models.DecimalField(max_digits=10, decimal_places=2)
    total_ttc = models.DecimalField(max_digits=10, decimal_places=2)
    fichier_pdf = models.BinaryField(null=True, blank=True)
    cree_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')

    class Meta:
        db_table = 'avoir'
        ordering = ('-date', '-id')
        constraints = (models.UniqueConstraint(fields=('organisme', 'numero'), name='un_numero_d_avoir_par_organisme'),)

    def __str__(self):
        return self.numero


class CoordonneesOpco(models.Model):
    """SCRUM-301 : coordonnées d'un OPCO pour le centre (facture adressée à l'OPCO en subrogation), gardées et
    pré-remplies la fois suivante."""

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='coordonnees_opco')
    opco = models.CharField(max_length=100)
    raison_sociale = models.CharField(max_length=255)
    adresse = models.CharField(max_length=500)
    siret = models.CharField(max_length=14)
    email = models.EmailField(max_length=254, blank=True, default='')

    class Meta:
        db_table = 'coordonnees_opco'
        constraints = (models.UniqueConstraint(fields=('organisme', 'opco'), name='des_coordonnees_par_opco_et_organisme'),)

    def __str__(self):
        return self.raison_sociale


class StructureFranceTravail(models.Model):
    """SCRUM-291 : structure France Travail à qui le centre facture (dépôt sur Chorus Pro) : les dernières valeurs
    saisies, gardées et pré-remplies la fois suivante (une seule par centre, mise à jour à chaque saisie)."""

    organisme = models.OneToOneField(Organisme, on_delete=models.CASCADE, related_name='structure_france_travail')
    raison_sociale = models.CharField(max_length=255)
    siret = models.CharField(max_length=14)

    class Meta:
        db_table = 'structure_france_travail'

    def __str__(self):
        return self.raison_sociale


# ---- SCRUM-313 : Agent IA, analyse des questionnaires et des réclamations (amélioration continue, indicateurs 30 à 32) ----

class AnalyseIA(models.Model):
    """Une analyse des questionnaires prêts (« Analyser les réponses ») : note de satisfaction à chaud (calculée par le
    code, RG5), son évolution sur 3 mois et les constats de l'IA, contrôlés (RG6, RG7). `constats` : [{couleur:
    POINT_FORT | A_AMELIORER | DEMANDE_CLIENT | RECLAMATION, texte, source}], sans aucun nom de personne."""

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='analyses_ia')
    date = models.DateTimeField(auto_now_add=True)
    utilisateur = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    note_satisfaction = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    note_precedente = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    nb_reponses = models.PositiveIntegerField(default=0)
    nb_reclamations = models.PositiveIntegerField(default=0)
    constats = models.JSONField(default=list)

    class Meta:
        db_table = 'analyse_ia'
        ordering = ('-date', '-id')


class QuestionnaireAnalyse(models.Model):
    """Questionnaire d'une session (élément d'envoi) ou réclamation (sa réponse) déjà analysé, avec le nombre de
    réponses analysées : il n'est plus proposé, sauf s'il en reçoit de nouvelles (RG8)."""

    analyse = models.ForeignKey(AnalyseIA, on_delete=models.CASCADE, related_name='questionnaires')
    session = models.ForeignKey(Session, on_delete=models.CASCADE, related_name='+')
    element = models.ForeignKey(EnvoiElement, on_delete=models.CASCADE, related_name='+')
    reponse = models.ForeignKey(ReponseQuestionnaire, on_delete=models.CASCADE, null=True, blank=True, related_name='+')
    nb_reponses = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = 'questionnaire_analyse'
        ordering = ('id',)


class ActionAmelioration(models.Model):
    """Action du plan d'amélioration continue proposée par l'IA (SCRUM-313 : statut PROPOSEE seulement), décidée par le
    gestionnaire (SCRUM-314 : à faire, en cours, faite, écartée)."""

    class Statut(models.TextChoices):
        PROPOSEE = 'PROPOSEE', 'Proposée par l’IA'
        A_FAIRE = 'A_FAIRE', 'À faire'
        EN_COURS = 'EN_COURS', 'En cours'
        FAITE = 'FAITE', 'Faite'
        ECARTEE = 'ECARTEE', 'Écartée'

    organisme = models.ForeignKey(Organisme, on_delete=models.CASCADE, related_name='actions_amelioration')
    analyse = models.ForeignKey(AnalyseIA, on_delete=models.SET_NULL, null=True, blank=True, related_name='actions')
    texte = models.CharField(max_length=500)
    origine = models.CharField(max_length=255, blank=True, default='')  # ex. « Rythme · 5 stagiaires »
    session = models.ForeignKey(Session, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    formation = models.ForeignKey(Formation, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    statut = models.CharField(max_length=8, choices=Statut.choices, default=Statut.PROPOSEE)
    responsable = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    echeance = models.DateField(null=True, blank=True)
    motif = models.CharField(max_length=500, blank=True, default='')
    date_creation = models.DateTimeField(auto_now_add=True)
    date_decision = models.DateTimeField(null=True, blank=True)
    decide_par = models.ForeignKey(Utilisateur, on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    date_realisation = models.DateField(null=True, blank=True)

    class Meta:
        db_table = 'action_amelioration'
        ordering = ('date_creation', 'id')
