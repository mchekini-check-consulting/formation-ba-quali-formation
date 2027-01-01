import re
from decimal import Decimal
from typing import ClassVar
from zoneinfo import ZoneInfo

from rest_framework import serializers

from quali_formation import objectifs as regles_objectifs
from quali_formation.blocs import blocs_manquants, manques_reconnaissance
from quali_formation.models import (
    Apprenant,
    Entreprise,
    Envoi,
    EnvoiDestinataire,
    EnvoiElement,
    Formateur,
    FormateurDocument,
    Formation,
    Item,
    Sequence,
    Session,
    reference_est_quiz,
)
from quali_formation.verification_email import probleme_domaine


class ItemSerializer(serializers.ModelSerializer):
    # Mêmes noms de champs JSON que les autres backends (id, nom, description, creeLe)
    creeLe = serializers.DateTimeField(source="cree_le", read_only=True)

    class Meta:
        model = Item
        fields = ("id", "nom", "description", "creeLe")

    def validate_nom(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("nom obligatoire")
        return value

    def validate_description(self, value):
        value = (value or "").strip()
        return value or None


class ObjectifsSequenceField(serializers.Field):
    """SCRUM-110 (RG-110-6) : les objectifs d'une séquence par leurs lettres, ex. ["A", "C"] ; facultatif. Les lettres
    sont contrôlées à l'enregistrement (FormationService.enregistrer), qui connaît la liste des objectifs."""

    def __init__(self, **kwargs):
        super().__init__(source='*', required=False, **kwargs)

    def to_representation(self, sequence):
        rang = {o.pk: i for i, o in enumerate(sequence.formation.objectifs.all())}
        return [regles_objectifs.lettre(p) for p in sorted(rang[lien.objectif_id] for lien in sequence.liens_objectifs.all())]

    def to_internal_value(self, data):
        if not isinstance(data, list) or not all(isinstance(x, str) for x in data):
            raise serializers.ValidationError('Liste de lettres attendue, par exemple ["A", "C"].')
        return {'objectifs': data}


class SequenceSerializer(serializers.ModelSerializer):
    """RG18 : titre, durée, modalité, contenu, méthodes obligatoires ; supports et évaluation facultatifs. SCRUM-110 :
    `objectifs` (lettres) remplace « Objectif visé », gardé facultatif pour les anciennes données."""

    duree_heures = serializers.DecimalField(max_digits=7, decimal_places=2, min_value=0)
    objectifs = ObjectifsSequenceField()

    class Meta:
        model = Sequence
        # SCRUM-311 : `id` (lecture seule) pour choisir les séquences d'un quiz de fin de module
        fields = ('id', 'titre', 'duree_heures', 'objectif_vise', 'objectifs', 'modalite', 'contenu', 'methodes_activites',
                  'supports', 'evaluation')
        read_only_fields = ('id',)
        extra_kwargs: ClassVar = {'supports': {'required': False}, 'evaluation': {'required': False}}


class SessionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Session
        fields = ('id', 'date_debut', 'date_fin', 'lieu', 'nombre_places')
        extra_kwargs: ClassVar = {'lieu': {'required': False}, 'nombre_places': {'required': False},
                                  # SCRUM-294 : dates facultatives en base (brouillon) mais obligatoires ici (RG38)
                                  'date_debut': {'required': True, 'allow_null': False},
                                  'date_fin': {'required': True, 'allow_null': False}}


class AutreInformationSerializer(serializers.Serializer):
    # RG12 : le titre est obligatoire
    titre = serializers.CharField()
    contenu = serializers.CharField(allow_blank=True, required=False, default='')


class ObjectifSerializer(serializers.Serializer):
    """SCRUM-110 : un objectif de la formation, sa lettre (RG-110-2) et les numéros des séquences qui le travaillent."""

    id = serializers.IntegerField()
    lettre = serializers.CharField()
    libelle = serializers.CharField()
    sequences = serializers.ListField(child=serializers.IntegerField())


class FormationSerializer(serializers.ModelSerializer):
    """Lecture : la formation avec son programme, ses sessions, les blocs Qualiopi manquants et (SCRUM-110) ses objectifs
    et les contrôles du programme."""

    sequences = SequenceSerializer(many=True, read_only=True)
    sessions = SessionSerializer(many=True, read_only=True)
    blocs_manquants = serializers.SerializerMethodField()
    # Lus depuis le compte qui a créé la formation (son centre, son prénom et son nom), y compris pour les formations
    # enregistrées avec les anciennes valeurs du prototype ; à défaut de compte, la valeur enregistrée.
    organisme = serializers.SerializerMethodField()
    preparee_par = serializers.SerializerMethodField()
    objectifs = serializers.SerializerMethodField()
    alertes_objectifs = serializers.SerializerMethodField()
    manques_reconnaissance = serializers.SerializerMethodField()

    class Meta:
        model = Formation
        fields = ('id', 'reference', 'version', 'intitule', 'duree_heures', 'modalite', 'statut', 'publication',
                  'organisme', 'preparee_par', 'valeurs', 'autres_informations', 'date_creation', 'date_mise_a_jour',
                  'sequences', 'sessions', 'blocs_manquants', 'objectifs', 'alertes_objectifs',
                  'manques_reconnaissance')

    def get_organisme(self, formation):
        centre = formation.proprietaire.organisme if formation.proprietaire else None
        return centre.raison_sociale if centre else formation.organisme

    def get_preparee_par(self, formation):
        if formation.proprietaire is None:
            return formation.preparee_par
        return formation.proprietaire.nom_complet

    def get_blocs_manquants(self, formation):
        return [b.id for b in blocs_manquants(formation.valeurs, formation.modalite, formation.sequences.count())]

    def get_objectifs(self, formation):
        objectifs, par_sequence = regles_objectifs.lus(formation)
        return ObjectifSerializer([
            {'id': o.pk, 'lettre': regles_objectifs.lettre(i), 'libelle': o.libelle,
             'sequences': [n for n, positions in enumerate(par_sequence, start=1) if i in positions]}
            for i, o in enumerate(objectifs)], many=True).data

    def get_alertes_objectifs(self, formation):
        return regles_objectifs.alertes_objectifs(formation)

    def get_manques_reconnaissance(self, formation):
        # SCRUM-296 (RG8) : le détail du bloc « Reconnaissance et document remis » pour la pop-up « Valider »
        return manques_reconnaissance(formation.valeurs, formation.modalite)


class FormationEcritureSerializer(serializers.Serializer):
    """Écriture : le contenu du formulaire et l'action demandée (brouillon ou valider)."""

    action = serializers.ChoiceField(choices=['brouillon', 'valider'])
    forcer = serializers.BooleanField(required=False, default=False)  # « Valider quand même » (RG14)
    doublon_accepte = serializers.BooleanField(required=False, default=False)  # même intitulé accepté (SCRUM-20)
    intitule = serializers.CharField(allow_blank=True, max_length=255)
    duree_heures = serializers.DecimalField(max_digits=7, decimal_places=2, allow_null=True, required=False, default=None)
    modalite = serializers.ChoiceField(choices=Formation.Modalite.choices)
    # Organisme et « Préparée par » ne sont pas saisis : ils viennent du compte connecté (FormationService.enregistrer)
    valeurs = serializers.DictField(required=False, default=dict)
    autres_informations = AutreInformationSerializer(many=True, required=False, default=list)
    sequences = SequenceSerializer(many=True, required=False, default=list)
    # SCRUM-110 : libellés des objectifs dans l'ordre (A, B, C…) ; absent : repris du texte `valeurs['objectifs']`
    objectifs = serializers.ListField(child=serializers.CharField(max_length=500, allow_blank=True, trim_whitespace=True),
                                      required=False)


# ---- Sessions et planning (SCRUM-25) ----

class FormateurSerializer(serializers.ModelSerializer):
    """Lecture d'un formateur ; statut, NDA et nombre de sessions : SCRUM-119 (`nombre_sessions` : annotation posée
    quand la liste est lue par le service)."""

    nombre_sessions = serializers.SerializerMethodField()

    class Meta:
        model = Formateur
        fields = ('id', 'prenom', 'nom', 'email', 'telephone', 'specialites', 'entreprise', 'statut', 'numero_nda',
                  'nombre_sessions')

    def get_nombre_sessions(self, formateur):
        nombre = getattr(formateur, 'nombre_sessions', None)
        return formateur.sessions.count() if nombre is None else nombre


class FormateurDocumentSerializer(serializers.ModelSerializer):
    """Document enregistré d'un formateur (SCRUM-119), sans son contenu."""

    class Meta:
        model = FormateurDocument
        fields = ('id', 'type', 'nom_fichier', 'format', 'taille', 'date_ajout')


class FormateurFicheSerializer(FormateurSerializer):
    """SCRUM-295 : formateur ouvert en modification : ses informations et ses documents déjà enregistrés (sans leur
    contenu), pour les afficher et respecter les limites (1 CV, 5 diplômes)."""

    documents = FormateurDocumentSerializer(many=True, read_only=True)

    class Meta(FormateurSerializer.Meta):
        fields = (*FormateurSerializer.Meta.fields, 'documents')


class ApprenantSerializer(serializers.ModelSerializer):
    """Lecture d'un apprenant (SCRUM-112). `entreprise` : raison sociale de son entreprise cliente, à défaut l'ancien
    texte libre (SCRUM-166). `nombre_sessions` : présent quand la liste est lue par le service."""

    entreprise = serializers.SerializerMethodField()
    entreprise_id = serializers.IntegerField(source='entreprise_cliente_id', read_only=True, allow_null=True)
    nombre_sessions = serializers.SerializerMethodField()

    class Meta:
        model = Apprenant
        fields = ('id', 'prenom', 'nom', 'email', 'telephone', 'statut', 'entreprise', 'entreprise_id', 'poste',
                  'nombre_sessions')

    def get_entreprise(self, apprenant):
        return apprenant.entreprise_cliente.raison_sociale if apprenant.entreprise_cliente_id else apprenant.entreprise

    def get_nombre_sessions(self, apprenant):
        nombre = getattr(apprenant, 'nombre_sessions', None)
        return apprenant.sessions.count() if nombre is None else nombre


class EntrepriseSerializer(serializers.ModelSerializer):
    """Entreprise cliente du centre : proposée dans la fenêtre « Nouvel apprenant » (SCRUM-112) et affichée dans l'onglet
    Entreprises clientes (SCRUM-120). `interlocuteur` : prénom et nom de l'interlocuteur principal (vide s'il n'y en a
    pas) ; `nombre_salaries` : apprenants du centre rattachés à l'entreprise (annotation posée par le service)."""

    interlocuteur = serializers.SerializerMethodField()
    nombre_salaries = serializers.SerializerMethodField()

    class Meta:
        model = Entreprise
        fields = ('id', 'raison_sociale', 'siret', 'ville', 'opco', 'interlocuteur', 'nombre_salaries')  # liste SCRUM-120

    def get_interlocuteur(self, entreprise):
        return f'{entreprise.interlocuteur_prenom} {entreprise.interlocuteur_nom}'.strip()

    def get_nombre_salaries(self, entreprise):
        nombre = getattr(entreprise, 'nombre_salaries', None)
        return entreprise.apprenants.filter(organisme_id=entreprise.organisme_id).count() if nombre is None else nombre


class EntrepriseFicheSerializer(EntrepriseSerializer):
    """SCRUM-295 : entreprise ouverte en modification : tous les champs du panneau de création, préremplis."""

    adresse_facturation_identique = serializers.SerializerMethodField()

    class Meta(EntrepriseSerializer.Meta):
        fields = (*EntrepriseSerializer.Meta.fields, 'forme_juridique', 'code_naf', 'adresse', 'code_postal',
                  'adresse_facturation_identique', 'adresse_facturation', 'email', 'interlocuteur_prenom',
                  'interlocuteur_nom', 'interlocuteur_role', 'interlocuteur_email', 'interlocuteur_telephone')

    def get_adresse_facturation_identique(self, entreprise):
        return not entreprise.adresse_facturation.strip()


class PersonneCreationSerializer(serializers.Serializer):
    """Écriture d'un formateur (SCRUM-26) ou d'un apprenant (SCRUM-27) :
    prénom, nom et e-mail obligatoires, e-mail au format valide."""

    prenom = serializers.CharField(max_length=100, error_messages={'blank': 'Indiquez le prénom.', 'required': 'Indiquez le prénom.'})
    nom = serializers.CharField(max_length=100, error_messages={'blank': 'Indiquez le nom.', 'required': 'Indiquez le nom.'})
    email = serializers.EmailField(max_length=255, error_messages={
        'blank': "Indiquez l'e-mail.", 'required': "Indiquez l'e-mail.", 'invalid': "Format d'e-mail invalide"})
    # SCRUM-166 : facultative, vide = « Individuel »
    entreprise = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')

    def validate_email(self, email):
        # SCRUM-295 : en modification, seule une adresse changée est vérifiée (context « email_actuel »)
        if email == self.context.get('email_actuel'):
            return email
        return domaine_verifie(email)


MSG_TELEPHONE = 'Le téléphone doit contenir 10 chiffres'
MSG_STATUT = 'Le statut est obligatoire'


class ApprenantCreationSerializer(PersonneCreationSerializer):
    """Écriture d'un apprenant (SCRUM-27, complétée par SCRUM-112) : téléphone facultatif (10 chiffres, espaces,
    points et tirets ignorés), statut obligatoire, entreprise cliente et poste facultatifs."""

    telephone = serializers.CharField(max_length=30, required=False, allow_blank=True, default='')
    statut = serializers.ChoiceField(choices=Apprenant.Statut.choices, error_messages={
        'required': MSG_STATUT, 'blank': MSG_STATUT, 'null': MSG_STATUT, 'invalid_choice': MSG_STATUT})
    entreprise_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    poste = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')

    def validate_telephone(self, telephone):
        return _telephone_verifie(telephone)


MSG_NDA = 'Le NDA doit contenir 11 chiffres'
# SCRUM-295 : NDA obligatoire pour un sous-traitant, à la création comme à la modification
MSG_NDA_OBLIGATOIRE = 'Le NDA est obligatoire pour un sous-traitant (11 chiffres)'


def _telephone_verifie(telephone):
    """10 chiffres, espaces, points et tirets ignorés ; vide accepté."""
    chiffres = re.sub(r'[\s.-]', '', telephone)
    if chiffres and not re.fullmatch(r'\d{10}', chiffres):
        raise serializers.ValidationError(MSG_TELEPHONE)
    return chiffres


MSG_TITRE_FORMATEUR = 'Indiquez le titre ou la qualité du formateur.'


def _titre_formateur():
    """SCRUM-298 (RG1, RG2) : « Titre ou qualité » (champ `specialites`), obligatoire, 255 caractères au plus, espaces
    de début et de fin retirés."""
    return serializers.CharField(max_length=255, trim_whitespace=True, error_messages={
        'blank': MSG_TITRE_FORMATEUR, 'required': MSG_TITRE_FORMATEUR, 'null': MSG_TITRE_FORMATEUR})


class FormateurCreationSerializer(PersonneCreationSerializer):
    """Écriture d'un formateur (SCRUM-26, complétée par SCRUM-119) : statut facultatif ; le NDA a 11 chiffres
    (espaces ignorés). SCRUM-298 : titre ou qualité obligatoire. SCRUM-295 : NDA obligatoire pour un sous-traitant ;
    téléphone facultatif (10 chiffres)."""

    specialites = _titre_formateur()
    statut = serializers.ChoiceField(choices=Formateur.Statut.choices, required=False, allow_blank=True, default='')
    numero_nda = serializers.CharField(max_length=30, required=False, allow_blank=True, default='')
    telephone = serializers.CharField(max_length=30, required=False, allow_blank=True, default='')

    def validate_numero_nda(self, numero_nda):
        chiffres = re.sub(r'\s', '', numero_nda)
        if chiffres and not re.fullmatch(r'\d{11}', chiffres):
            raise serializers.ValidationError(MSG_NDA)
        return chiffres

    def validate_telephone(self, telephone):
        return _telephone_verifie(telephone)

    def validate(self, attrs):
        if attrs.get('statut') == Formateur.Statut.SOUS_TRAITANT and not attrs.get('numero_nda'):
            raise serializers.ValidationError({'numero_nda': [MSG_NDA_OBLIGATOIRE]})
        return attrs


class TitreFormateurSerializer(serializers.Serializer):
    """SCRUM-298 (RG4) : PATCH /formateurs/<id>/ : seulement le titre ou la qualité (les autres clés sont ignorées)."""

    specialites = _titre_formateur()


MSG_OBLIGATOIRE = 'Champ obligatoire'
MSG_SIRET = 'Le SIRET doit contenir 14 chiffres'
MSG_EMAIL = "Format d'e-mail invalide"


def _obligatoire(longueur):
    return serializers.CharField(max_length=longueur, error_messages={
        'required': MSG_OBLIGATOIRE, 'blank': MSG_OBLIGATOIRE, 'null': MSG_OBLIGATOIRE})


def _facultatif(longueur):
    return serializers.CharField(max_length=longueur, required=False, allow_blank=True, default='')


def domaine_verifie(email):
    """Complément SCRUM-208 : domaine inexistant ou qui ne reçoit pas d'e-mails -> erreur du champ (saisie conservée)."""
    probleme = probleme_domaine(email) if email else None
    if probleme:
        raise serializers.ValidationError(probleme)
    return email


def _email_facultatif():
    return serializers.EmailField(max_length=255, required=False, allow_blank=True, default='',
                                  error_messages={'invalid': MSG_EMAIL})


class EntrepriseCreationSerializer(serializers.Serializer):
    """SCRUM-113 : écriture d'une entreprise cliente. Obligatoires : raison sociale, SIRET (14 chiffres, espaces
    ignorés), adresse, code postal, ville, et l'adresse de facturation si elle n'est pas identique. Facultatifs : forme
    juridique, code NAF, e-mail de l'entreprise, interlocuteur principal (e-mail valide, téléphone à 10 chiffres)."""

    raison_sociale = _obligatoire(255)
    siret = _obligatoire(30)
    forme_juridique = _facultatif(100)
    code_naf = _facultatif(10)
    adresse = _obligatoire(255)
    code_postal = _obligatoire(10)
    ville = _obligatoire(255)
    adresse_facturation_identique = serializers.BooleanField(required=False, default=True)
    adresse_facturation = _facultatif(255)
    email = _email_facultatif()
    interlocuteur_prenom = _facultatif(100)
    interlocuteur_nom = _facultatif(100)
    interlocuteur_role = serializers.ChoiceField(choices=Entreprise.Role.choices, required=False, allow_blank=True, default='')
    interlocuteur_email = _email_facultatif()
    interlocuteur_telephone = serializers.CharField(max_length=30, required=False, allow_blank=True, default='')

    # SCRUM-295 : en modification, seule une adresse changée est vérifiée (context « emails_actuels »)
    def validate_email(self, email):
        return email if email == self.context.get('emails_actuels', {}).get('email') else domaine_verifie(email)

    def validate_interlocuteur_email(self, email):
        actuel = self.context.get('emails_actuels', {}).get('interlocuteur_email')
        return email if email == actuel else domaine_verifie(email)

    def validate_siret(self, siret):
        chiffres = re.sub(r'\s', '', siret)
        if not re.fullmatch(r'\d{14}', chiffres):
            raise serializers.ValidationError(MSG_SIRET)
        return chiffres

    def validate_interlocuteur_telephone(self, telephone):
        chiffres = re.sub(r'[\s.-]', '', telephone)
        if chiffres and not re.fullmatch(r'\d{10}', chiffres):
            raise serializers.ValidationError(MSG_TELEPHONE)
        return chiffres

    def validate(self, attrs):
        identique = attrs.pop('adresse_facturation_identique')
        if identique:
            attrs['adresse_facturation'] = ''
        elif not attrs['adresse_facturation'].strip():
            raise serializers.ValidationError({'adresse_facturation': [MSG_OBLIGATOIRE]})
        return attrs


class SessionPlanningSerializer(serializers.ModelSerializer):
    """Lecture : une session de la page Sessions et planning (liste par onglets : SCRUM-167).

    Le classement par onglet (en cours, à venir, passées) se fait à l'écran, à partir des dates."""

    formation_intitule = serializers.CharField(source='formation.intitule', read_only=True)
    nombre_apprenants = serializers.SerializerMethodField()
    # SCRUM-167 : colonne « Formateur » de la liste (prénom et nom, triés par nom)
    formateurs_noms = serializers.SerializerMethodField()

    class Meta:
        model = Session
        fields = ('id', 'formation', 'formation_intitule', 'date_debut', 'date_fin', 'heure_debut', 'heure_fin',
                  'duree_heures', 'modalite', 'lieu', 'lien_classe_virtuelle', 'cofinancee_fse', 'nombre_places', 'statut',
                  'formateurs', 'formateurs_noms', 'apprenants', 'nombre_apprenants')

    def get_nombre_apprenants(self, session):
        return len(session.apprenants.all())  # apprenants préchargés par la vue

    def get_formateurs_noms(self, session):
        formateurs = sorted(session.formateurs.all(), key=lambda f: (f.nom.lower(), f.prenom.lower(), f.pk))
        return [{'id': f.pk, 'prenom': f.prenom, 'nom': f.nom} for f in formateurs]  # formateurs préchargés


# Champs obligatoires selon la modalité de la session (SCRUM-166)
CHAMPS_MODALITE = {
    Session.Modalite.PRESENTIEL: ('lieu',),
    Session.Modalite.DISTANCIEL: ('lien_classe_virtuelle',),
    Session.Modalite.MIXTE: ('lieu', 'lien_classe_virtuelle'),
}


class ApprenantInscritSerializer(serializers.ModelSerializer):
    """SCRUM-179 : un apprenant inscrit à une session (onglet Apprenants). `entreprise` : raison sociale de son
    entreprise cliente, à défaut l'ancien texte libre ; vide = « Individuel »."""

    entreprise = serializers.SerializerMethodField()

    class Meta:
        model = Apprenant
        fields = ('id', 'prenom', 'nom', 'email', 'statut', 'entreprise', 'poste')

    def get_entreprise(self, apprenant):
        return apprenant.entreprise_cliente.raison_sociale if apprenant.entreprise_cliente_id else apprenant.entreprise


class FormateurAffecteSerializer(serializers.ModelSerializer):
    """SCRUM-180 : un formateur de la session (onglet Formateurs) ; SCRUM-298 : avec son titre ou sa qualité."""

    class Meta:
        model = Formateur
        fields = ('id', 'prenom', 'nom', 'email', 'entreprise', 'statut', 'specialites')


class AjoutFormateursSerializer(serializers.Serializer):
    """SCRUM-180 : POST /sessions/<id>/formateurs/ -> {"formateurs": [identifiants]} (au moins un)."""

    formateurs = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False)


class AjoutApprenantsSerializer(serializers.Serializer):
    """SCRUM-179 : POST /sessions/<id>/apprenants/ -> {"apprenants": [identifiants]} (au moins un)."""

    apprenants = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False)


class SessionCreationSerializer(serializers.Serializer):
    """Écriture : étape 1 (tous les champs obligatoires, plus d'heures depuis SCRUM-166), formateurs (étape 2)
    et apprenants (étape 3).
    Les listes vides sont acceptées ici : la règle « au moins un » est dans le service (message dédié)."""

    formation = serializers.PrimaryKeyRelatedField(queryset=Formation.objects.all())
    date_debut = serializers.DateField()
    date_fin = serializers.DateField()
    duree_heures = serializers.DecimalField(max_digits=7, decimal_places=2, min_value=Decimal('0.01'))
    modalite = serializers.ChoiceField(choices=Session.Modalite.choices)
    lieu = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')
    lien_classe_virtuelle = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')
    cofinancee_fse = serializers.BooleanField(required=False, default=False)  # SCRUM-271 (RG-E23) : emblème FSE+
    nombre_places = serializers.IntegerField(min_value=1)
    formateurs = serializers.PrimaryKeyRelatedField(queryset=Formateur.objects.all(), many=True, required=False, default=list)
    apprenants = serializers.PrimaryKeyRelatedField(queryset=Apprenant.objects.all(), many=True, required=False, default=list)

    def validate(self, attrs):
        # SCRUM-166 : présentiel -> lieu ; distanciel -> lien de classe virtuelle ; mixte -> les deux
        erreurs = {}
        for champ in CHAMPS_MODALITE[attrs['modalite']]:
            attrs[champ] = attrs[champ].strip()
            if not attrs[champ]:
                erreurs[champ] = ['Ce champ est obligatoire.']
        if erreurs:
            raise serializers.ValidationError(erreurs)
        return attrs


class SessionModificationSerializer(SessionCreationSerializer):
    """SCRUM-36 : PUT /sessions/<id>/ -> mêmes champs et mêmes règles que l'étape 1 de la création (SCRUM-166).
    SCRUM-294 : formateurs et apprenants facultatifs (absents : inchangés) ; envoyés, ils remplacent ceux de la session."""

    formateurs = serializers.PrimaryKeyRelatedField(queryset=Formateur.objects.all(), many=True, required=False, default=None)
    apprenants = serializers.PrimaryKeyRelatedField(queryset=Apprenant.objects.all(), many=True, required=False, default=None)


class BrouillonSessionSerializer(serializers.Serializer):
    """SCRUM-294 : « Enregistrer le brouillon » : seule la formation est obligatoire ; les autres champs de la création
    peuvent rester vides. `etape_brouillon` : étape où rouvrir le brouillon (1 à 3)."""

    formation = serializers.PrimaryKeyRelatedField(queryset=Formation.objects.all())
    date_debut = serializers.DateField(required=False, allow_null=True, default=None)
    date_fin = serializers.DateField(required=False, allow_null=True, default=None)
    duree_heures = serializers.DecimalField(max_digits=7, decimal_places=2, min_value=Decimal('0.01'), required=False,
                                            allow_null=True, default=None)
    modalite = serializers.ChoiceField(choices=Session.Modalite.choices, required=False, default=Session.Modalite.PRESENTIEL)
    lieu = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')
    lien_classe_virtuelle = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')
    nombre_places = serializers.IntegerField(min_value=1, required=False, allow_null=True, default=None)
    etape_brouillon = serializers.IntegerField(min_value=1, max_value=3, required=False, default=1)
    formateurs = serializers.PrimaryKeyRelatedField(queryset=Formateur.objects.all(), many=True, required=False, default=list)
    apprenants = serializers.PrimaryKeyRelatedField(queryset=Apprenant.objects.all(), many=True, required=False, default=list)


class BrouillonLectureSerializer(SessionPlanningSerializer):
    """SCRUM-294 : un brouillon de la liste (onglet « Brouillons ») et pour le rouvrir : avec son étape."""

    class Meta(SessionPlanningSerializer.Meta):
        fields = (*SessionPlanningSerializer.Meta.fields, 'etape_brouillon')


MSG_PERIODE = 'La date « au » doit être postérieure ou égale à la date « du ».'


class RechercheSessionsSerializer(serializers.Serializer):
    """SCRUM-196 : GET /sessions/?recherche=&formation=&formateur=&modalite=&du=&au= (paramètres facultatifs et
    cumulables ; `formation` et `formateur` : identifiants ; `du` et `au` : dates AAAA-MM-JJ)."""

    recherche = serializers.CharField(required=False, default='', max_length=200)
    formation = serializers.IntegerField(required=False, min_value=1)
    formateur = serializers.IntegerField(required=False, min_value=1)
    modalite = serializers.ChoiceField(choices=Session.Modalite.choices, required=False, default='')
    # Période « Du … au … » (demande de la BA) : sessions qui ont au moins un jour dans la période
    du = serializers.DateField(required=False)
    au = serializers.DateField(required=False)

    def validate(self, attrs):
        if attrs.get('du') and attrs.get('au') and attrs['au'] < attrs['du']:
            raise serializers.ValidationError({'au': [MSG_PERIODE]})
        return attrs


# ---- Envois d'une session (SCRUM-170) ----
class ElementEnvoiSerializer(serializers.Serializer):
    """Un élément choisi à l'étape « Quoi ? » : document type (type du modèle) ou questionnaire (identifiant)."""

    type = serializers.ChoiceField(choices=EnvoiElement.Type.choices)
    reference = serializers.CharField(max_length=40)


class DestinataireEnvoiSerializer(serializers.Serializer):
    """Un destinataire coché à l'étape « À qui ? »."""

    categorie = serializers.ChoiceField(choices=EnvoiDestinataire.Categorie.choices)
    id = serializers.IntegerField(min_value=1)


class ProgrammerEnvoiSerializer(serializers.Serializer):
    """POST /sessions/<id>/envois/ : les 4 étapes doivent être remplies, sinon 400 et rien n'est enregistré."""

    elements = serializers.ListField(child=ElementEnvoiSerializer(), min_length=1, max_length=50)
    destinataires = serializers.ListField(child=DestinataireEnvoiSerializer(), min_length=1, max_length=1000)
    date = serializers.DateField()
    heure = serializers.TimeField()
    mode = serializers.ChoiceField(choices=Envoi.Mode.choices)


class LignePlanSerializer(serializers.Serializer):
    """SCRUM-202 : une ligne cochée du plan type : code, date et heure d'envoi, fichier ou questionnaire facultatif."""

    code = serializers.CharField(max_length=30)
    date = serializers.DateField()
    heure = serializers.TimeField()
    element = ElementEnvoiSerializer(required=False, allow_null=True)


class CreerPlanSerializer(serializers.Serializer):
    """POST /sessions/<id>/plan/ : les lignes cochées."""

    lignes = serializers.ListField(child=LignePlanSerializer(), min_length=1, max_length=20)


class DecalageEnvoiSerializer(serializers.Serializer):
    """SCRUM-198 : un envoi coché et sa nouvelle date."""

    id = serializers.IntegerField()
    date = serializers.DateField()
    heure = serializers.TimeField()
    # Date choisie dans la fenêtre ou l'alerte de décalage (vrai), report automatique (faux) ; absente : inchangée
    date_choisie = serializers.BooleanField(required=False)


class DecalerEnvoisSerializer(serializers.Serializer):
    """POST /sessions/<id>/envois/decaler : les envois cochés (liste vide pour « Ne rien décaler »)."""

    envois = serializers.ListField(child=DecalageEnvoiSerializer(), allow_empty=True, max_length=200)


class DestinataireAnnulationSerializer(serializers.Serializer):
    categorie = serializers.ChoiceField(choices=('APPRENANT', 'ENTREPRISE', 'FORMATEUR'))
    id = serializers.IntegerField()


class AnnulationSessionSerializer(serializers.Serializer):
    """SCRUM-32 : POST /sessions/<id>/annuler : prévenir par e-mail, et qui."""

    prevenir = serializers.BooleanField(default=False)
    destinataires = serializers.ListField(child=DestinataireAnnulationSerializer(), allow_empty=True, required=False,
                                          default=list, max_length=500)


class DateAPartSerializer(serializers.Serializer):
    """SCRUM-199 : POST /sessions/<id>/apprenants/<a>/envois/<envoi>/date : date de son envoi à part."""

    date = serializers.DateField()
    heure = serializers.TimeField()


class EnvoisArriveeSerializer(serializers.Serializer):
    """SCRUM-199 : POST /sessions/<id>/apprenants/<a>/envois : envois du plan type déjà partis à lui envoyer
    maintenant, envois à venir (et leur date pour lui)."""

    envoyer = serializers.ListField(child=serializers.IntegerField(), allow_empty=True, max_length=200)
    a_venir = serializers.ListField(child=DecalageEnvoiSerializer(), allow_empty=True, max_length=200)


class AjouterElementSerializer(ElementEnvoiSerializer):
    """POST /sessions/<id>/envois/<envoi>/element : le fichier ou le questionnaire, et une nouvelle date (obligatoire
    seulement si celle de l'envoi est passée)."""

    date = serializers.DateField(required=False)
    heure = serializers.TimeField(required=False)


class LignePlanSortieSerializer(serializers.Serializer):
    """SCRUM-202 : une ligne proposée par GET /sessions/<id>/plan/."""

    code = serializers.CharField()
    nom = serializers.CharField()
    attente = serializers.CharField()
    mode = serializers.CharField()
    categories = serializers.ListField()
    date_conseillee = serializers.DateField()
    heure_conseillee = serializers.TimeField(format='%H:%M')
    repere = serializers.CharField()
    depassee = serializers.BooleanField()
    date = serializers.DateField()
    heure = serializers.TimeField(format='%H:%M')
    motif_blocage = serializers.CharField(allow_blank=True)


RAPPELS = ('A_ENVOYER',)  # SCRUM-199 : pas encore reçus, hors des destinataires affichés sur la frise


class EnvoiSerializer(serializers.ModelSerializer):
    """Un envoi programmé, avec ses éléments et ses destinataires."""

    date = serializers.DateField(source='date_envoi')
    heure = serializers.TimeField(source='heure_envoi', format='%H:%M')
    elements = serializers.SerializerMethodField()
    destinataires = serializers.SerializerMethodField()
    depart = serializers.SerializerMethodField()  # SCRUM-175 : {date, heure} du départ réel, heure de Paris
    echecs = serializers.SerializerMethodField()  # SCRUM-208 : destinataires dont l'e-mail n'est pas parti
    # SCRUM-199 : « Aussi envoyé à … le JJ/MM » (apprenant ajouté en cours de route) et rappels « À envoyer vous-même »
    aussi = serializers.SerializerMethodField()
    a_envoyer = serializers.SerializerMethodField()

    class Meta:
        model = Envoi
        fields = ('id', 'date', 'heure', 'mode', 'date_creation', 'elements', 'destinataires', 'statut',
                  'motif_non_envoi', 'depart', 'echecs', 'code_plan', 'nom_plan', 'attente', 'motif_blocage',
                  'categories_plan', 'date_conseillee', 'heure_conseillee', 'date_choisie', 'reporte_lendemain',
                  'annulation_session', 'aussi', 'a_envoyer')

    heure_conseillee = serializers.TimeField(format='%H:%M', allow_null=True)  # SCRUM-202

    def get_echecs(self, envoi):
        return sum(1 for d in envoi.destinataires.all() if d.statut == 'ECHEC')

    def get_depart(self, envoi):
        if envoi.date_envoi_reelle is None:
            return None
        paris = envoi.date_envoi_reelle.astimezone(ZoneInfo('Europe/Paris'))
        return {'date': paris.date().isoformat(), 'heure': paris.strftime('%H:%M')}

    def get_elements(self, envoi):
        return [self._element(envoi, e) for e in envoi.elements.all()]

    @staticmethod
    def _element(envoi, e):
        """Demande de la BA (onglet Questionnaires) : questionnaire d'un envoi parti -> `reponses` sur `attendus`
        (destinataires qui l'ont reçu, pas ceux en échec SCRUM-208)."""
        element = {'type': e.type, 'reference': e.reference, 'nom': e.nom}
        if e.type == EnvoiElement.Type.QUESTIONNAIRE:  # SCRUM-278 : un quiz a son onglet (frise de l'onglet Quiz)
            element['quiz'] = reference_est_quiz(e.reference)
        if e.type == EnvoiElement.Type.QUESTIONNAIRE and envoi.statut == Envoi.Statut.ENVOYE:
            recus = {d.pk for d in envoi.destinataires.all() if d.statut in ('', EnvoiDestinataire.Statut.ENVOYE)}
            element['attendus'] = len(recus)
            element['reponses'] = e.reponses.filter(destinataire_id__in=recus).count()
        return element

    def get_destinataires(self, envoi):
        return [{'categorie': d.categorie, 'id': d.entreprise_id or d.apprenant_id or d.formateur_id, 'nom': d.nom,
                 'email': d.email} for d in envoi.destinataires.all() if d.statut not in RAPPELS]

    def get_aussi(self, envoi):
        return [{'nom': d.nom, 'date': d.date_envoi.astimezone(ZoneInfo('Europe/Paris')).date().isoformat()}
                for d in envoi.destinataires.all()
                if d.ajoute_apres and d.statut == EnvoiDestinataire.Statut.ENVOYE and d.date_envoi]

    def get_a_envoyer(self, envoi):
        return [{'id': d.pk, 'categorie': d.categorie, 'personne': d.apprenant_id or d.entreprise_id, 'nom': d.nom}
                for d in envoi.destinataires.all()
                if d.statut == EnvoiDestinataire.Statut.A_ENVOYER]
