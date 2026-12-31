from django.urls import path, register_converter

from quali_formation import views


class SiretConverter:
    """Chiffres et espaces seulement : toute autre adresse répond 404 sans atteindre la recherche (rien d'autre
    qu'un numéro ne peut ainsi arriver dans les logs)."""

    regex = '[0-9 ]{1,32}'

    def to_python(self, valeur):
        return valeur

    def to_url(self, valeur):
        return valeur


register_converter(SiretConverter, 'siret')

# Routes de l'API, montées sous /api/ dans config/urls.py
urlpatterns = [
    path('sante/', views.sante),
    # Créer un compte (SCRUM-15) : POST /auth/register
    path('auth/register', views.inscription),
    # Se connecter (SCRUM-16) : POST /auth/login
    path('auth/login', views.connexion),
    # Compte connecté (connexion mémorisée par la session) : GET /auth/moi
    path('auth/moi', views.moi),
    path('emails/verification', views.verification_email),  # complément SCRUM-208 : domaine d'une adresse
    # SCRUM-203 : cloche (notifications du compte connecté)
    path('notifications/', views.notifications),
    path('notifications/<int:pk>/lue', views.notification_lue),
    # SCRUM-281 : taux de remplissage et de présence du tableau de bord, selon la période
    path('tableau-de-bord/indicateurs', views.indicateurs_tableau_de_bord),
    path('tableau-de-bord/graphique-chiffre-affaires', views.graphique_chiffre_affaires),  # SCRUM-300
    # SCRUM-282 : actions à traiter du tableau de bord (sans période)
    path('tableau-de-bord/actions', views.actions_tableau_de_bord),
    # SCRUM-283 : conformité Qualiopi du tableau de bord (sans période)
    path('tableau-de-bord/qualiopi', views.qualiopi_tableau_de_bord),
    # Se déconnecter (SCRUM-17, menu du profil SCRUM-19) : POST /auth/logout
    path('auth/logout', views.deconnexion),
    path('formations/', views.formations),
    path('formations/<int:pk>/', views.formation),
    path('formations/ia/proposition/', views.proposition_formation_ia),
    path('formations/ia/programme/', views.programme_formation_ia),
    path('formations/<int:pk>/publier/', views.publier),
    path('formations/<int:pk>/retirer-publication/', views.retirer_publication),
    path('formations/<int:pk>/archiver/', views.archiver),
    path('formations/<int:pk>/restaurer/', views.restaurer),
    path('formations/<int:pk>/sessions/', views.sessions),
    # Sessions et planning (SCRUM-25)
    path('sessions/', views.sessions_planning),
    # Brouillons de session (SCRUM-294) : liste, enregistrement, suppression, « Créer la session »
    path('sessions/brouillons/', views.brouillons_session),
    path('sessions/brouillons/<int:pk>/', views.brouillon_session),
    path('sessions/brouillons/<int:pk>/creer', views.creer_session_brouillon),
    # Fiche d'une session (SCRUM-168) : en-tête et nombres des onglets
    path('sessions/<int:pk>/', views.fiche_session),
    # Apprenants d'une session (SCRUM-179) : liste, ajout, retrait
    path('sessions/<int:pk>/annulation', views.apercu_annulation),  # SCRUM-32 : avertissement
    path('sessions/<int:pk>/annuler', views.annuler_session),  # SCRUM-32
    path('sessions/<int:pk>/apprenants/', views.apprenants_session),
    path('sessions/<int:pk>/apprenants/<int:apprenant>/', views.retirer_apprenant_session),
    # SCRUM-199 : apprenant ajouté ou retiré en cours de route
    path('sessions/<int:pk>/apprenants/<int:apprenant>/retrait', views.apercu_retrait_apprenant),
    path('sessions/<int:pk>/apprenants/<int:apprenant>/envois', views.envois_apprenant_ajoute),
    path('sessions/<int:pk>/apprenants/<int:apprenant>/envois/<int:envoi>/date', views.date_a_part),
    # Entreprises d'une session (SCRUM-181) : calculées à partir des apprenants inscrits, lecture seule
    path('sessions/<int:pk>/entreprises/', views.entreprises_session),
    # Formateurs d'une session (SCRUM-180) : liste, ajout, retrait
    path('sessions/<int:pk>/formateurs/', views.formateurs_session),
    path('sessions/<int:pk>/formateurs/<int:formateur>/', views.retirer_formateur_session),
    # Documents d'une session (SCRUM-220) : liste et modèle utilisé, génération (un PDF par apprenant ou par
    # entreprise cliente), téléchargement du PDF figé (organisme connecté seulement)
    # Envois d'une session (SCRUM-170) : programmer un envoi depuis l'onglet Documents, liste des envois
    path('sessions/<int:pk>/envois/', views.envois_session),
    # Modifier ou supprimer un envoi programmé (SCRUM-173) : PUT / DELETE
    # Importer un document pour un envoi (SCRUM-205) : fichier envoyé dès son choix, rattaché à l'envoi ensuite
    path('sessions/<int:pk>/envois/fichiers/', views.fichiers_envoi),
    path('sessions/<int:pk>/envois/fichiers/<int:fichier>/copie', views.copie_fichier_envoi),  # SCRUM-284
    path('sessions/<int:pk>/envois/decaler', views.decaler_envois),  # SCRUM-198 : dates de la session changées
    path('sessions/<int:pk>/envois/<int:envoi>/', views.envoi_session),
    path('sessions/<int:pk>/envois/<int:envoi>/envoyer', views.envoyer_envoi),  # SCRUM-176
    path('sessions/<int:pk>/envois/<int:envoi>/element', views.element_a_ajouter),  # SCRUM-202
    path('sessions/<int:pk>/plan/', views.plan_session),  # SCRUM-202 : plan type
    # SCRUM-174 : fenêtre « Destinataires » d'un envoi, document exact reçu par un destinataire
    # SCRUM-172 : onglet Questionnaires (réponses reçues, en lecture seule)
    path('sessions/<int:pk>/questionnaires/<int:reponse>/', views.reponse_questionnaire_session),
    path('sessions/<int:pk>/envois/<int:envoi>/destinataires/', views.destinataires_envoi),
    path('sessions/<int:pk>/envois/<int:envoi>/destinataires/<int:destinataire>/documents/<int:numero>',
         views.document_recu),
    # SCRUM-208 : corriger l'adresse d'un destinataire en échec, renvoyer aux destinataires en échec
    path('sessions/<int:pk>/envois/<int:envoi>/destinataires/<int:destinataire>/email', views.corriger_adresse),
    path('sessions/<int:pk>/envois/<int:envoi>/destinataires/<int:destinataire>/envoyer', views.envoyer_rappel),  # SCRUM-199
    path('sessions/<int:pk>/envois/<int:envoi>/renvoyer', views.renvoyer_envoi),
    # Visualiser un document d'un envoi (SCRUM-207) : lecture seule, ou en Word pour un document importé
    path('sessions/<int:pk>/envois/<int:envoi>/elements/<int:numero>/', views.element_envoi),
    path('sessions/<int:pk>/envois/<int:envoi>/elements/<int:numero>/export.docx', views.element_envoi_word),
    path('sessions/<int:pk>/envois/<int:envoi>/elements/<int:numero>/fichier', views.element_envoi_fichier),
    path('sessions/<int:pk>/documents/', views.documents_session),
    path('sessions/<int:pk>/facturation/', views.facturation_session),  # SCRUM-287 : onglet Facturation
    path('sessions/<int:pk>/factures/', views.creer_facture),  # SCRUM-288 : « Nouvelle facture »
    path('sessions/<int:pk>/factures/preparation/', views.preparation_facture),  # SCRUM-288 : fenêtre pré-remplie
    path('factures/<int:pk>/', views.facture),  # SCRUM-289 : fenêtre de la facture (aperçu)
    path('factures/<int:pk>/pdf/', views.pdf_facture),  # SCRUM-289 : PDF à télécharger
    path('factures/<int:pk>/envoi/', views.envoi_facture),  # SCRUM-290 : fenêtre d'envoi pré-remplie
    path('factures/<int:pk>/envoyer/', views.envoyer_facture),  # SCRUM-290 : numéro, PDF figé, e-mail
    path('factures/<int:pk>/depot/', views.depot_facture),  # SCRUM-301 : dépôt sur le portail de l'OPCO
    path('factures/<int:pk>/depot/certificats/<int:apprenant>/', views.certificat_depot),  # SCRUM-301 : pièce à déposer
    path('factures/<int:pk>/depot/presences/', views.presences_depot),  # SCRUM-291 : états de présence (Chorus Pro)
    path('factures/<int:pk>/paiements/', views.paiements_facture),  # SCRUM-292 : enregistrer un paiement
    path('factures/<int:pk>/relancer/', views.relancer_facture),  # SCRUM-292 : e-mail de rappel
    path('factures/<int:pk>/avoir/', views.avoir_facture),  # SCRUM-293 : annuler par un avoir
    path('avoirs/<int:pk>/pdf/', views.pdf_avoir),  # SCRUM-293 : PDF de l'avoir
    path('sessions/<int:pk>/documents/<str:type_modele>/generer', views.generer_documents_session),
    path('sessions/<int:pk>/documents/<int:document>/pdf', views.pdf_document_session),
    path('formateurs/', views.formateurs),
    # SCRUM-298 : PATCH /formateurs/<id>/ : titre ou qualité du formateur (seul champ modifiable pour l'instant)
    path('formateurs/<int:pk>/', views.formateur),
    path('formateurs/<int:pk>/documents/', views.formateur_documents),
    path('apprenants/', views.apprenants),
    # Entreprises clientes du centre (SCRUM-112)
    path('entreprises/', views.entreprises),
    path('annuaire-entreprises/', views.annuaire_entreprises),
    # Informations du centre à la première connexion (SCRUM-221)
    path('organisme/', views.organisme),
    path('organisme/emails/', views.parametres_emails),  # SCRUM-206 : e-mails d'envoi du centre (Paramètres)
    path('organisme/emails/etat/', views.etat_parametres_emails),  # SCRUM-206 : adresse renseignée ? (onglet Documents)
    path('organisme/facturation/', views.parametres_facturation),  # SCRUM-299 : paramètres de facturation (Paramètres)
    path('organisme/facturation/etat/', views.etat_parametres_facturation),  # SCRUM-299 : IBAN, BIC et RCS remplis ?
    path('organisme/export-comptable/', views.export_comptable),  # SCRUM-302 : factures, avoirs et paiements
    path('organisme/parametres/', views.parametres_organisme),  # SCRUM-304 : identité, contacts, conditions de vente
    path('organisme/parametres/etat/', views.etat_parametres_organisme),  # SCRUM-304 : informations à compléter
    path('reponses/<str:lien>/', views.reponse_questionnaire),  # SCRUM-204 : page publique de réponse, sans connexion
    # Recherche d'une entreprise par SIRET (service partagé : SCRUM-221, puis SCRUM-113)
    path('entreprises/<siret:siret>/', views.entreprise),
    # Bibliothèque (SCRUM-234) : formations qui ont au moins un élément propre (tuiles)
    path('bibliotheque/', views.bibliotheque),
    # Questionnaires et quiz de l'organisme (SCRUM-235) : GET /formulaires/?type=QUESTIONNAIRE|QUIZ
    path('formulaires/', views.formulaires),
    # SCRUM-242 : import d'un questionnaire ou d'un quiz (Word ou Excel, rien n'est enregistré) et modèle Excel
    path('formulaires/import', views.importer_formulaire),
    path('formulaires/modele-import', views.modele_import_formulaire),
    path('formulaires/ia/quiz/', views.quiz_ia),
    # Page d'un questionnaire ou d'un quiz et sa version fournie (SCRUM-236) : <id> = « origine-CODE » ou identifiant
    path('formulaires/<str:identifiant>/', views.formulaire),
    path('formulaires/<str:identifiant>/origine', views.formulaire_origine),
    # SCRUM-241 : « Rétablir le modèle d'origine » d'un questionnaire fourni (RG62)
    path('formulaires/<str:identifiant>/reinitialiser', views.reinitialiser_formulaire),
    # Copies propres à une formation (SCRUM-240) : formations proposées dans « Dupliquer », copies d'une formation,
    # création (au clic sur « Enregistrer ») et « Rétablir le questionnaire de la Bibliothèque »
    path('formulaires/<str:identifiant>/formations', views.formulaire_formations),
    path('formations/<int:pk>/formulaires/', views.formulaires_formation),
    path('formations/<int:pk>/formulaires/<str:identifiant>/', views.copie_formulaire_formation),
    path('formations/<int:pk>/formulaires/<str:identifiant>/reinitialiser', views.reinitialiser_copie_formulaire),
    # Modèles d'origine et modèles génériques du compte (SCRUM-211)
    path('modeles/', views.modeles),
    path('modeles/<str:type_modele>', views.modele),
    # Importer son propre document Word (SCRUM-215) : POST /modeles/<type>/import (rien n'est enregistré)
    path('modeles/<str:type_modele>/import', views.importer_modele),
    # Télécharger un modèle en Word (SCRUM-216) : GET /modeles/<type>/export.docx (dernière version enregistrée)
    path('modeles/<str:type_modele>/export.docx', views.exporter_modele),
    # Rétablir le modèle d'origine (SCRUM-217) : GET /modeles/<type>/origine (lecture seule),
    # POST /modeles/<type>/reinitialiser (le modèle générique du compte redevient celui d'origine)
    path('modeles/<str:type_modele>/origine', views.modele_origine),
    path('modeles/<str:type_modele>/reinitialiser', views.retablir_modele),
    # Dupliquer un modèle générique pour une formation (SCRUM-218) : GET /modeles/<type>/formations (fenêtre
    # « Dupliquer »), POST /formations/<id>/modeles/<type>/ (création au clic sur « Enregistrer », RG8)
    path('modeles/<str:type_modele>/formations', views.formations_pour_duplication),
    path('formations/<int:pk>/modeles/<str:type_modele>/', views.modele_formation),
    # Modèles de la formation (SCRUM-219) : liste « Modèles par formation », dossier d'une formation, modèle de la
    # formation (GET / PUT ci-dessus), « Rétablir le modèle générique » (RG19 : contenu remplacé par le modèle
    # générique actuel) et téléchargement en Word
    path('formations/<int:pk>/modeles/', views.dossier_formation),
    # Bibliothèque, « Créer un document » pour une formation (RG-M30 à RG-M33)
    path('formations/<int:pk>/documents/', views.documents_formation),
    path('formations/<int:pk>/documents/<int:document>/', views.document_formation),
    path('formations/<int:pk>/documents/<int:document>/export.docx', views.exporter_document_formation),
    path('formations/<int:pk>/modeles/<str:type_modele>/reinitialiser', views.retablir_modele_formation),
    path('formations/<int:pk>/modeles/<str:type_modele>/export.docx', views.exporter_modele_formation),
    # Variables du panneau de l'éditeur (SCRUM-214) : GET /variables/
    path('variables/', views.variables),
    # SCRUM-248 : Yousign (sandbox) : état de la connexion, « Tester la connexion »
    path('yousign/', views.yousign),
    path('yousign/test', views.tester_yousign),
    path('ia/test/', views.tester_ia),
    path('agent-ia/', views.agent_ia),
    path('agent-ia/analyser/', views.analyser_agent_ia),
    path('agent-ia/responsables/', views.responsables_agent_ia),
    path('agent-ia/actions/<int:pk>/accepter/', views.accepter_action_ia),
    path('agent-ia/actions/<int:pk>/ecarter/', views.ecarter_action_ia),
    # SCRUM-262 : envoyer un document pour signature depuis la Bibliothèque
    # Émargement, lot A (SCRUM-263 à 265) ; écran du formateur et QR code : sans compte
    path('sessions/<int:pk>/emargement/', views.emargement_session),
    path('sessions/<int:pk>/emargement/<int:feuille>/', views.feuille_emargement),
    path('sessions/<int:pk>/emargement/<int:feuille>/lancer', views.lancer_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/qr', views.qr_feuille),
    # SCRUM-266 : modifier la feuille (retirer, ajouter un apprenant, changer de formateur)
    path('sessions/<int:pk>/emargement/<int:feuille>/apprenants/<int:apprenant>/retirer', views.retirer_apprenant_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/apprenants/', views.apprenants_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/formateur/', views.formateur_feuille),
    # SCRUM-267 : modèle de la feuille (« Importer ▾ »)
    path('sessions/<int:pk>/emargement/<int:feuille>/modele', views.modele_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/modele/import', views.importer_modele_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/horaires', views.horaires_feuille),  # SCRUM-267 (RG-E50)
    path('sessions/<int:pk>/formateurs/<int:formateur>/lien', views.lien_formateur),
    path('organisme/emargement/', views.parametres_emargement),
    path('emargement/formateur/<str:lien>/', views.ecran_formateur),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/', views.feuille_formateur),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/lancer', views.lancer_feuille_formateur),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/qr', views.qr_feuille_formateur),
    path('emargement/scan/<str:jeton>/', views.scanner_qr),
    # SCRUM-269 : lien personnel de l'apprenant ; « Envoyer le lien » (gestionnaire, formateur)
    path('emargement/lien/<str:lien>/', views.lien_apprenant),
    path('emargement/lien/<str:lien>/signer', views.signer_par_lien),
    path('sessions/<int:pk>/emargement/<int:feuille>/apprenants/<int:apprenant>/lien', views.envoyer_lien_apprenant),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/apprenants/<int:apprenant>/lien',
         views.envoyer_lien_apprenant_formateur),
    # SCRUM-270 : départ anticipé et suivi en direct (gestionnaire, formateur)
    path('sessions/<int:pk>/emargement/<int:feuille>/apprenants/<int:apprenant>/depart', views.depart_apprenant),
    path('sessions/<int:pk>/emargement/<int:feuille>/suivi', views.suivi_feuille),
    # SCRUM-271 (1/2) : clôture (gestionnaire, formateur) et commentaire d'une feuille non émargée
    path('sessions/<int:pk>/emargement/<int:feuille>/cloturer', views.cloturer_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/commentaire', views.commentaire_feuille),
    # SCRUM-271 (2/2) : feuille PDF et preuves (gestionnaire), présences d'un apprenant (sa fiche)
    path('sessions/<int:pk>/emargement/<int:feuille>/feuille.pdf', views.pdf_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/preuves.pdf', views.preuves_feuille),
    path('sessions/<int:pk>/emargement/<int:feuille>/preuves', views.preuves_ecran),
    path('apprenants/<int:pk>/presences', views.presences_apprenant),
    # SCRUM-274 (RG-E33) : état de présence de la session, en PDF ou en Excel
    path('sessions/<int:pk>/etat-presence.<str:format_fichier>', views.etat_presence),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/cloturer', views.cloturer_feuille_formateur),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/apprenants/<int:apprenant>/depart',
         views.depart_apprenant_formateur),
    path('emargement/formateur/<str:lien>/feuilles/<int:feuille>/suivi', views.suivi_feuille_formateur),
    # SCRUM-268 : téléphone de l'apprenant (laissez-passer donné par le scan)
    path('emargement/presence/<str:acces>/', views.presence_apprenant),
    path('emargement/presence/<str:acces>/code', views.code_apprenant),
    path('emargement/presence/<str:acces>/verifier', views.verifier_code_apprenant),
    path('emargement/presence/<str:acces>/pas-moi', views.pas_moi_apprenant),
    path('emargement/presence/<str:acces>/signer', views.signer_presence),
    path('signatures/preparer', views.preparer_signature),
    path('signatures/', views.envoyer_signature),
    path('signatures/personnes/<str:cle>/', views.completer_personne),
    path('sessions/<int:pk>/signatures/', views.signatures_session),
]
