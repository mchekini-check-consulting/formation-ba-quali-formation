import { Navigate } from 'react-router-dom'
import Layout from './components/Layout'
import ConnexionDialog from './compte/ConnexionDialog'
import CreerCompte from './pages/CreerCompte'
import PremiereConnexion from './pages/PremiereConnexion'
import TableauDeBord from './pages/TableauDeBord'
import FormationDetail from './pages/FormationDetail'
import FormationForm from './pages/FormationForm'
import AgentIa from './agentIa/AgentIa'
import FormationsListe from './pages/FormationsListe'
import Items from './pages/Items'
import BientotDisponible from './pages/BientotDisponible'
import NouvelleSession from './pages/NouvelleSession'
import SessionsPlanning from './pages/SessionsPlanning'
import { FicheSession } from './sessions/FicheSession'
import ListePartiesPrenantes from './pages/ListePartiesPrenantes'
import Parametres from './parametres/Parametres'
import LandingPage from './landing/LandingPage'
import RepondreQuestionnaire from './reponses/RepondreQuestionnaire'
import { PageFeuille } from './emargement/FeuilleConsultation'
import { PageEcranSession, PageFeuilleFormateur, PageLienFormateur } from './emargement/PagesEcran'
import { PageLien, PageScan } from './emargement/PageScan'
import {
  AncienneAdresseModeles, Bibliotheque, DossierFormation, ModeleFormationNouveau, ModeleFormationOuvert, ModeleOuvert, ModelesGeneriques,
  FormulaireOuvert, NouveauFormulaire, NouvelleCopie, RubriqueQuestionnaires, RubriqueQuiz,
  DocumentFormationNouveau, DocumentFormationOuvert, NouveauFormulaireFormation,
} from './modeles/Modeles'

// Routes de l'application (utilisées par main.jsx et par les tests)
export const routes = [
  // Landing page (SCRUM-14) : première page du site pour un visiteur non connecté
  { path: '/', element: <LandingPage /> },
  // Créer un compte (SCRUM-15) : page plein écran, sans barre latérale
  { path: '/creer-un-compte', element: <CreerCompte /> },
  // Se connecter (SCRUM-16) : pop-up par-dessus la landing page
  { path: '/se-connecter', element: <><LandingPage /><ConnexionDialog /></> },
  // Informations du centre à la première connexion (SCRUM-221) : page plein écran, sans barre latérale
  { path: '/premiere-connexion', element: <PremiereConnexion /> },
  // Répondre à un questionnaire (SCRUM-204) : page publique ouverte par le lien personnel, sans compte ni menu
  { path: '/repondre/:lien', element: <RepondreQuestionnaire /> },
  // Émargement (SCRUM-264, SCRUM-265) : écran du formateur par son lien personnel et QR code scanné par l'apprenant,
  // pages publiques sans compte ni menu
  { path: '/emargement/formateur/:lien', element: <PageLienFormateur /> },
  { path: '/emargement/formateur/:lien/:feuille', element: <PageFeuilleFormateur /> },
  { path: '/emargement/scan/:jeton', element: <PageScan /> },
  { path: '/emargement/lien/:lien', element: <PageLien /> }, // SCRUM-269 : lien personnel de l'apprenant
  {
    element: <Layout />,
    children: [
      { path: '/tableau-de-bord', element: <TableauDeBord /> },
      { path: '/formations', element: <FormationsListe /> },
      { path: '/formations/nouvelle', element: <FormationForm /> },
      { path: '/formations/:id/modifier', element: <FormationForm /> },
      { path: '/formations/:id', element: <FormationDetail /> },
      // Sessions et planning (SCRUM-25)
      { path: '/sessions', element: <SessionsPlanning /> },
      // Fiche d'une session (SCRUM-168) : remplace la page de la SCRUM-220 (sessions/SessionDetail, plus affichée)
      { path: '/sessions/:id', element: <FicheSession /> },
      // Émargement (SCRUM-263, SCRUM-265) : une feuille en consultation, l'écran formateur ouvert depuis le compte
      { path: '/sessions/:id/emargement/:feuille', element: <PageFeuille /> },
      { path: '/sessions/:id/emargement/:feuille/ecran', element: <PageEcranSession /> },
      { path: '/sessions/nouvelle', element: <><SessionsPlanning key="sous-panneau" /><NouvelleSession /></> }, // panneau par-dessus la liste (SCRUM-166) ; key : liste rechargée à la fermeture
      // SCRUM-294 : brouillon rouvert à son étape, par-dessus la liste (onglet « Brouillons »)
      { path: '/sessions/brouillons/:id', element: <><SessionsPlanning key="sous-panneau" ongletInitial="brouillons" /><NouvelleSession key="brouillon" /></> },
      { path: '/parties-prenantes', element: <ListePartiesPrenantes /> }, // SCRUM-209
      // Bibliothèque (SCRUM-234, ancien menu « Modèles » de l'épic SCRUM-125) : rubriques et dossiers des formations
      { path: '/bibliotheque', element: <Bibliotheque /> },
      { path: '/bibliotheque/documents-types', element: <ModelesGeneriques /> },
      // Document type ouvert dans l'éditeur (SCRUM-211, SCRUM-213)
      { path: '/bibliotheque/documents-types/:type', element: <ModeleOuvert /> },
      // Rubriques remplies à partir de SCRUM-235
      { path: '/bibliotheque/questionnaires', element: <RubriqueQuestionnaires /> },
      { path: '/bibliotheque/quiz', element: <RubriqueQuiz /> },
      // Page d'un questionnaire ou d'un quiz (SCRUM-236)
      // Nouveau questionnaire ou quiz (SCRUM-238)
      { path: '/bibliotheque/questionnaires/nouveau', element: <NouveauFormulaire type="QUESTIONNAIRE" /> },
      { path: '/bibliotheque/quiz/nouveau', element: <NouveauFormulaire type="QUIZ" /> },
      { path: '/bibliotheque/questionnaires/:id', element: <FormulaireOuvert /> },
      { path: '/bibliotheque/quiz/:id', element: <FormulaireOuvert /> },
      // SCRUM-219 : dossier d'une formation (tuile de la Bibliothèque), modèle de la formation dans l'éditeur
      { path: '/bibliotheque/formations/:formation', element: <DossierFormation /> },
      // Copie d'un questionnaire ou d'un quiz propre à une formation (SCRUM-240) : nouvelle (créée à « Enregistrer »)
      // ou déjà enregistrée
      { path: '/bibliotheque/formations/:formation/formulaires/:source/nouveau', element: <NouvelleCopie /> },
      { path: '/bibliotheque/formations/:formation/formulaires/:id', element: <FormulaireOuvert /> },
      // « Créer un document » (RG-M30 à RG-M33) : élément créé à partir de zéro (créé à « Enregistrer »), document créé
      { path: '/bibliotheque/formations/:formation/documents/nouveau', element: <DocumentFormationNouveau /> },
      { path: '/bibliotheque/formations/:formation/documents/:document', element: <DocumentFormationOuvert /> },
      { path: '/bibliotheque/formations/:formation/questionnaires/nouveau', element: <NouveauFormulaireFormation type="QUESTIONNAIRE" /> },
      { path: '/bibliotheque/formations/:formation/quiz/nouveau', element: <NouveauFormulaireFormation type="QUIZ" /> },
      { path: '/bibliotheque/formations/:formation/:type', element: <ModeleFormationOuvert /> },
      // SCRUM-218 : nouveau modèle de la formation, créé seulement à « Enregistrer » (RG8)
      { path: '/bibliotheque/formations/:formation/:type/nouveau', element: <ModeleFormationNouveau /> },
      // Anciennes adresses /modeles/... : renvoi vers la même page de la Bibliothèque
      { path: '/modeles/*', element: <AncienneAdresseModeles /> },
      // Fonctionnalités du menu ou du profil pas encore développées (SCRUM-19)
      // Paramètres en rubriques (SCRUM-303) : /parametres ouvre « Identité du centre »
      { path: '/parametres', element: <Parametres /> },
      { path: '/parametres/:rubrique', element: <Parametres /> },
      { path: '/bientot-disponible/:code', element: <BientotDisponible /> },
      { path: '/agent-ia', element: <AgentIa /> }, // SCRUM-313
      // Écran d'exemple de l'équipe (GET / POST /items)
      { path: '/items', element: <Items /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]
