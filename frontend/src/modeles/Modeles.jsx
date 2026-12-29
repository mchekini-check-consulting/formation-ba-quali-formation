import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ConfirmerQuitter } from '../components/ConfirmerQuitter'
import { PageEnChargement } from '../components/ErreurChargement'
import { useProtectionQuitter } from '../components/protectionQuitter'
import { ConfirmDialog, Modal } from '../components/Modal'
import { EnTetePage } from '../components/EnTetePage'
import Icone from '../components/Icone'
import { useToast } from '../components/toastContext'
import { ART_COL, themeDe } from '../formations/themes'
import {
  adresseBibliotheque, filtrerFormations, initiales, LIEN_BIBLIOTHEQUE, LIEN_DOCUMENTS_TYPES, lienDocumentType,
  LIEN_QUESTIONNAIRES, LIEN_QUIZ, lienCopieFormulaire, lienDocumentFormation, lienDossier, lienFormulaire, lienModeleFormation,
  lienNouvelleCopie, RUBRIQUES, SEUIL_RECHERCHE, FEUILLE_EMARGEMENT, texteNombre,
} from './bibliotheque'
import { DocumentModele } from './DocumentModele'
import { FenetreCreerDocument } from './FenetreCreerDocument'
import { FenetreDupliquer } from './FenetreDupliquer'
import { FenetreGenerique } from './FenetreGenerique'
import { FenetreOrigine } from './FenetreOrigine'
import { FenetreBibliothequeFormulaire } from './formulaires/FenetreBibliothequeFormulaire'
import { FenetreOrigineFormulaire } from './formulaires/FenetreOrigineFormulaire'
import { PageFormulaire } from './formulaires/PageFormulaire'
import { BandeauImport, FenetreImporterQuiz, PanneauImport } from './formulaires/ImportFormulaire'
import { BandeauQuizIa, CarteQuizIa, FenetreQuizIa } from './formulaires/QuizIa'
import { useQuizIa } from './formulaires/useQuizIa'
import { MESSAGE_A_RELIRE, MESSAGE_QUIZ_ENREGISTRE } from './formulaires/serviceQuizIa'
import { useIaActive } from '../parametres/useIaActive'
import { appliquerImport } from './formulaires/reglesImport'
import { useImportFormulaire } from './formulaires/useImportFormulaire'
import {
  ajouterPartie, ajouterQuestion, CATEGORIES_VARIABLES, controler, insererVariable, modifier, nombreQuestions,
  nouveauFormulaire, numeroQuestion, totalPoints, TYPES_QUESTIONNAIRE, TYPES_QUIZ,
} from './formulaires/questions'
import { PanneauVariables } from './editeur/PanneauVariables'
import { EditeurDocument } from './editeur/EditeurDocument'
import { BoutonImportWord } from './editeur/BoutonImportWord'
import { CarteSignature } from './signature/CarteSignature'
import { EnvoiSignature } from './signature/FenetreEnvoiSignature'
import { classeEnregistrer } from './signature/reglesEnvoi'
import { estSignable, reglageInitial } from './signature/reglesSignature'
import {
  adresseExportWord, adresseExportWordFormation, creerModeleFormation, dossierFormation, enregistrerModele,
  enregistrerModeleFormation, formationsPourDuplication, importerWord, listerBibliotheque, listerModeles,
  creerCopie, creerFormulaire, enregistrerFormulaire, formationsPourDuplicationFormulaire, formulairesDeLaFormation,
  listerFormulaires, MESSAGE_ORIGINE_RETABLIE, messageDuplique, messageSupprime, peutSupprimer, supprimerFormulaire, messageCopieRetablie, peutRetablirOrigine, reinitialiserFormulaire, messageEnregistrementFormulaire, reinitialiserCopie, listerVariables, messageCreationFormation, obtenirFormulaire, messageGeneriqueRetabli, messageEnregistrementFormation, messageEnregistrement,
  nomFichierWord, obtenirModele, obtenirModeleFormation, retablirGenerique, STATUTS, statutFormulaire, telechargerWord,
  adresseExportWordDocumentFormation, creerElementFormation, enregistrerDocumentFormation, messageElementCree,
  obtenirDocumentFormation,
} from './serviceApi'
import '../styles/modeles.css'

// Chargement d'une donnée du backend pour une page : { donnee, erreur } ; `charger` doit être stable (useCallback)
function useChargement(charger) {
  // Résultat rattaché à son chargement : en changeant de modèle, l'ancien n'est plus affiché
  const [etat, setEtat] = useState({ charger: null, donnee: null, erreur: null })
  useEffect(() => {
    let actif = true
    charger().then((donnee) => { if (actif) setEtat({ charger, donnee, erreur: null }) })
      .catch((erreur) => { if (actif) setEtat({ charger, donnee: null, erreur }) })
    return () => { actif = false }
  }, [charger])
  return etat.charger === charger ? etat : { donnee: null, erreur: null }
}

// « ← Retour » et fil d'Ariane : toutes les étapes sont des liens, sauf la dernière (page affichée)
function FilAriane({ retour, etapes }) {
  const navigate = useNavigate()
  return (
    <div className="mod-fil">
      <button type="button" className="btn btn-line btn-sm" onClick={() => navigate(retour)}>← Retour</button>
      <nav aria-label="Fil d'Ariane">
        {etapes.map((e, i) => (i < etapes.length - 1
          ? <span key={e.libelle}><Link to={e.lien}>{e.libelle}</Link><span aria-hidden="true"> › </span></span>
          : <b key={e.libelle} aria-current="page">{e.libelle}</b>))}
      </nav>
    </div>
  )
}

const BIBLIOTHEQUE = { libelle: 'Bibliothèque', lien: LIEN_BIBLIOTHEQUE }
const DOCUMENTS_TYPES = { libelle: 'Documents types', lien: LIEN_DOCUMENTS_TYPES }
// SCRUM-275 : nombres des tuiles, lus dans les mêmes listes que les rubriques (le nombre est ce qu'on trouve en
// ouvrant la tuile) ; une liste qui ne se charge pas : tuile sans nombre
const chargerNombres = () => Promise.allSettled([listerModeles(), listerFormulaires('QUESTIONNAIRE'), listerFormulaires('QUIZ')])
  .then(([documents, questionnaires, quiz]) => [
    documents.status === 'fulfilled' ? documents.value.modeles.length : null,
    ...[questionnaires, quiz].map((r) => (r.status === 'fulfilled' ? r.value.formulaires.length : null)),
  ])
const chargerBibliotheque = () => listerBibliotheque()
const chargerListe = () => listerModeles()

// Bibliotheque-nouvelle : petit carré vert devant les titres de section (décoratif)
const TitreIcone = ({ nom }) => <span className="bib-titre-ic" aria-hidden="true"><Icone nom={nom} taille={15} /></span>

// « Ouvrir → » en bas des cartes (SCRUM-276) ; la flèche avance au survol
const Ouvrir = ({ texte = 'Ouvrir' }) => (
  <span className="bib-ouvrir" aria-hidden="true">{texte} <Icone nom="arrow" taille={15} /></span>
)

// Bibliotheque-v3 : pastilles du bandeau, avec les vrais nombres en gras (formations : celles qui ont au moins un
// document) ; sans le nombre tant qu'il n'est pas connu.
// Bibliotheque-nouvelle : le nombre dans un petit rond de couleur (documents types vert, questionnaires bleu, formations violet)
function PastillesBandeau({ nombres, formations }) {
  const [documents, questionnaires] = nombres ?? []
  const avecDocuments = formations ? formations.filter((f) => f.nombre_documents !== 0).length : null
  const pastilles = [
    { couleur: 'vert', nombre: documents, mots: ['document type', 'documents types'] },
    { couleur: 'bleu', nombre: questionnaires, mots: ['questionnaire', 'questionnaires'] },
    { couleur: 'violet', nombre: avecDocuments, mots: ['formation', 'formations'] },
  ]
  return (
    <ul className="bib-pastilles">
      {pastilles.map(({ couleur, nombre, mots }) => (
        <li key={couleur} className="bib-pastille">
          {typeof nombre === 'number' ? <><b className={`bib-n-${couleur}`}>{nombre}</b> {nombre > 1 ? mots[1] : mots[0]}</> : mots[1]}
        </li>
      ))}
      <li className="bib-pastille bib-pastille-auto"><Icone nom="check" taille={14} />Remplis automatiquement à chaque session</li>
    </ul>
  )
}

// Accueil-Bibliotheque-nouveau : carte d'une rubrique dans sa couleur : bandeau du haut (icône, nombre en pastille),
// nom, phrase, exemples et lien du bas ; toute la carte ouvre la rubrique
// Bibliotheque-nouvelle : carte blanche ; en haut, l'icône dans un carré en dégradé de la couleur de la carte et, à
// droite, le nombre en grand avec son mot en dessous ; lien du bas sous une ligne pointillée
function CarteRubrique({ rubrique: r, nombre, charge }) {
  const texte = typeof nombre === 'number' ? texteNombre(nombre, r.mot) : null
  return (
    <Link className={`bib-rubrique bib-rubrique-${r.couleur}`} to={r.lien} aria-label={texte ? `${r.libelle}, ${texte}` : r.libelle}>
      <span className="bib-rubrique-haut" aria-hidden="true">
        <span className={`bib-rubrique-ic bib-ic-${r.couleur}`}><Icone nom={r.icone} taille={24} /></span>
        {(texte || !charge) && (
          <span className="bib-rubrique-nombre">
            {charge ? <><strong>{nombre}</strong> <span>{texte.replace(/^\d+ /, '')}</span></> : '…'}
          </span>
        )}
      </span>
      <span className="bib-rubrique-bas" aria-hidden="true">
        <b>{r.libelle}</b>
        <span className="bib-rubrique-texte">{r.texte}</span>
        <span className="bib-exemples">{r.exemples.map((e) => <span key={e}>{e}</span>)}</span>
        <Ouvrir texte={r.creer && nombre === 0 ? r.creer : r.voir} />
      </span>
    </Link>
  )
}

// Tuile d'une formation (RG30) ; SCRUM-276 : initiales dans un carré, nom (coupé avec « … »), nombre de documents de
// son dossier et « Ouvrir → » ; le lecteur d'écran annonce le nom et le nombre. Le carré prend le dégradé du thème de
// la formation (themes.js), comme le bandeau de sa carte sur la page Formations, initiales en blanc
// Bibliotheque-v3 : liseré en haut et halo derrière le carré, de la couleur de la formation (variables --t1, --t2) ;
// Bibliotheque-nouvelle : plus de liseré ni de halo, petit halo du carré seulement, « Ouvrir → » en petit bouton
function TuileFormation({ formation }) {
  const [debut, fin] = ART_COL[themeDe(formation.intitule)]
  const nombre = formation.nombre_documents
  const documents = typeof nombre === 'number' ? texteNombre(nombre, ['document', 'documents']) : null
  return (
    <Link className="bib-tuile bib-tuile-formation" to={lienDossier(formation.id)} style={{ '--t1': debut, '--t2': fin }}
      aria-label={`Ouvrir le dossier ${formation.intitule}${documents ? `, ${documents}` : ''}`}>
      <span className="bib-tuile-initiales" style={{ backgroundImage: `linear-gradient(135deg, ${debut}, ${fin})`, color: '#fff' }} aria-hidden="true">{initiales(formation.intitule)}</span>
      <span className="bib-tuile-bas" aria-hidden="true">
        <span className="bib-tuile-nom" title={formation.intitule}>{formation.intitule}</span>
        {/* Le nombre à gauche, « Ouvrir → » à droite, sur la même ligne (prototype-bibliotheque) */}
        <span className="bib-ligne">
          {documents && <span className="bib-tuile-sous">{documents}</span>}
          <Ouvrir />
        </span>
      </span>
    </Link>
  )
}

// Section « Formations » : une tuile par formation qui a au moins un élément propre (RG60), par ordre alphabétique
// (RG36) ; au-delà de 12, « Rechercher une formation » (RG37).
// « Créer un document » pour une formation (RG-M01, RG-M30) : le libellé « Formations » n'est plus affiché (gardé pour les
// lecteurs d'écran) ; la première carte de la grille, toujours présente, ouvre la fenêtre « Créer un document »
function FormationsBibliotheque({ formations }) {
  const [recherche, setRecherche] = useState('')
  const [creer, setCreer] = useState(false)
  const affichees = useMemo(() => filtrerFormations(formations, recherche), [formations, recherche])
  // SCRUM-276 : cadre blanc « Formations », pastille du nombre de formations affichées, phrase grise
  return (
    <section className="bib-cadre bib-formations" aria-labelledby="bib-formations-titre">
      <div className="bib-cadre-tete">
        <div>
          <h2 id="bib-formations-titre">
            <TitreIcone nom="diplome" />Formations <span className="bib-compte" aria-label={`${affichees.length} formation${affichees.length > 1 ? 's' : ''}`}>{affichees.length}</span>
          </h2>
          <p>Les documents propres à chaque formation.</p>
        </div>
        {formations.length > SEUIL_RECHERCHE && (
          <input type="search" className="bib-recherche" placeholder="Rechercher une formation" aria-label="Rechercher une formation"
            value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        )}
      </div>
      <div className="bib-tuiles">
        <button type="button" className="bib-tuile bib-tuile-creer" onClick={() => setCreer(true)}>
          <span className="bib-tuile-plus" aria-hidden="true"><Icone nom="plus" taille={20} /></span>
          <span className="bib-tuile-texte">
            <span className="bib-tuile-nom">Créer un document</span>
            <span className="bib-tuile-sous">pour une formation</span>
          </span>
        </button>
        {affichees.map((f) => <TuileFormation key={f.id} formation={f} />)}
      </div>
      {creer && <FenetreCreerDocument onFermer={() => setCreer(false)} />}
    </section>
  )
}

// SCRUM-234 (maquette SCRUM-234-1) : la Bibliothèque remplace « Modèles » : 3 rubriques, puis les formations en tuiles.
// Plus de message « Pensez à remplir… » (RG13 : le rappel passera sur le tableau de bord).
// SCRUM-275 : entrée du menu principal, donc sans « ← Retour » (gardé sur les pages intérieures) ; petit titre et une
// phrase ; 3 grandes tuiles, toute la tuile ouvre la rubrique.
// SCRUM-276 (maquette prototype-bibliotheque (1)) : deux cadres blancs : « Modèles communs » (3 grandes cartes : icône,
// nom, nombre, « Ouvrir → ») puis « Formations » (carrés plus petits).
// Accueil-Bibliotheque-nouveau (prototype-interface-amelioree) : bandeau vert clair « Vos documents sont prêts » avec les
// vrais nombres, cartes des modèles communs chacune dans sa couleur ; cadre « Formations » inchangé.
export function Bibliotheque() {
  const { donnee, erreur } = useChargement(chargerBibliotheque)
  const { donnee: nombres } = useChargement(chargerNombres)
  return (
    <div className="wrap modeles">
      {/* Harmonisation sur Sessions : le titre de la page dans la barre du haut ; le bandeau garde son texte */}
      <EnTetePage titre="Bibliothèque" />
      <header className="bib-entete">
        <div>
          <p className="bib-entete-surtitre">Bibliothèque</p>
          <h2>Vos documents sont prêts</h2>
          <PastillesBandeau nombres={nombres} formations={donnee?.formations} />
        </div>
        <div className="bib-pile" aria-hidden="true">
          <span className="bib-feuille bib-feuille-3" />
          <span className="bib-feuille bib-feuille-2" />
          <span className="bib-feuille bib-feuille-1"><span /><span /><span /><span /></span>
          <span className="bib-coche">✓</span>
        </div>
      </header>
      <section className="bib-communs" aria-labelledby="bib-communs-titre">
        <div className="bib-section-titre"><h2 id="bib-communs-titre"><TitreIcone nom="dossier" />Modèles communs</h2><small>utilisés par toutes vos formations</small></div>
        <nav className="bib-rubriques" aria-label="Rubriques de la Bibliothèque">
          {RUBRIQUES.map((r, i) => <CarteRubrique key={r.lien} rubrique={r} nombre={nombres?.[i]} charge={Boolean(nombres)} />)}
        </nav>
      </section>
      {donnee
        ? <FormationsBibliotheque formations={donnee.formations} />
        : <PageEnChargement erreur={erreur} texte="Chargement des formations…" />}
    </div>
  )
}

// Anciennes adresses du menu « Modèles » (/modeles/...) : renvoi vers la même page de la Bibliothèque
export function AncienneAdresseModeles() {
  const { pathname } = useLocation()
  return <Navigate to={adresseBibliotheque(pathname)} replace />
}

// Une rubrique ouverte : retour et fil d'Ariane (avec `actions` à droite, SCRUM-235), puis son contenu. Demande de la
// BA : titre « Bibliothèque » plus affiché (comme l'accueil), gardé pour les lecteurs d'écran
export function DossierModeles({ titre, actions = null, children }) {
  return (
    <div className="wrap modeles">
      <h1 className="sr-only">Bibliothèque</h1>
      <div className="frm-barre">
        <FilAriane retour={LIEN_BIBLIOTHEQUE} etapes={[BIBLIOTHEQUE, { libelle: titre }]} />
        {actions && <div className="frm-barre-actions">{actions}</div>}
      </div>
      {children}
    </div>
  )
}


// SCRUM-212 : carte d'un modèle générique (maquette SCRUM-212-1) : miniature du vrai document (« Ouvrir » au survol),
// nom avec son repère de couleur, statut (RG4), « Rétablir le modèle d'origine » si modifié (SCRUM-217 : fenêtre
// du modèle d'origine, statut mis à jour après rétablissement) et « Dupliquer » (SCRUM-218 : fenêtre de choix de la
// formation, RG14 : seulement depuis les modèles génériques).
// RG7 : un clic sur la miniature ou le nom ouvre directement le modèle (éditeur : SCRUM-213).
// Carte d'un document (modèle générique ou modèle de la formation) : miniature, nom, statut, puis `actions`
// RG4 (SCRUM-247) : `etiquette` faux dans le dossier d'une formation (tout y est « Modèle de la formation »).
// SCRUM-235 : `miniature` (page d'un questionnaire ou d'un quiz) et `etiquette` texte ; sans `lien`, la carte ne
// s'ouvre pas encore (affichage d'un questionnaire : SCRUM-236).
function CarteDocument({ modele, lien = null, etiquette = true, miniature = null, children }) {
  const page = miniature || <DocumentModele contenu={modele.contenu} variables={modele.variables} />
  const libelle = typeof etiquette === 'string' ? etiquette : etiquette && (STATUTS[modele.statut] || modele.statut)
  const repere = `mod-modele-nom mod-type-${(modele.type || 'cree').toLowerCase()}` // RG-M31 : document créé, sans type
  return (
    <article className="mod-modele" aria-label={modele.nom}>
      {lien
        ? (
          <Link className="mod-mini" to={lien} aria-label={`Ouvrir ${modele.nom}`}>
            <span className="mod-mini-page" aria-hidden="true">{page}</span>
            <span className="mod-mini-ouvrir" aria-hidden="true"><Icone nom="oeil" taille={16} /> Ouvrir</span>
          </Link>
        )
        : <div className="mod-mini"><span className="mod-mini-page" aria-hidden="true">{page}</span></div>}
      <div className="mod-modele-corps">
        {lien ? <Link className={repere} to={lien}>{modele.nom}</Link> : <span className={repere}>{modele.nom}</span>}
        {libelle && <span className={`mod-statut-pastille mod-statut-${modele.statut.toLowerCase()}`}>{libelle}</span>}
        {children}
      </div>
    </article>
  )
}


// SCRUM-235 (maquette SCRUM-235-1, RG43, RG44, RG50) : carte d'un questionnaire ou d'un quiz, comme les documents
// types : vignette de la page, nom, étiquette seulement si le formulaire a changé (pas de « Modèle d'origine »),
// « Rétablir le modèle d'origine » si un questionnaire fourni a été modifié ou importé, « Dupliquer ».
// SCRUM-236 (RG45) : un clic sur la vignette ou le nom ouvre la page du formulaire
// SCRUM-240 (RG14, RG59) : « Dupliquer » ouvre la fenêtre de choix de la formation (comme les documents types)
// SCRUM-241 (RG62) : « Rétablir le modèle d'origine » -> confirmation ; rétabli : la carte perd son étiquette et le lien
function CarteFormulaire({ formulaire: initial, onSupprime }) {
  const toast = useToast()
  const [formulaire, setFormulaire] = useState(initial)
  const [dupliquer, setDupliquer] = useState(false)
  const [retablir, setRetablir] = useState(false)
  const [supprimer, setSupprimer] = useState(false)
  // SCRUM-243 (RG77) : un formulaire dupliqué pour une formation est refusé dès le clic (prototype « delform »)
  function demanderSuppression() {
    if (formulaire.nb_formations_copie) toast(messageDuplique(formulaire.nom, formulaire.nb_formations_copie))
    else setSupprimer(true)
  }
  const charger = useCallback(() => formationsPourDuplicationFormulaire(formulaire.id), [formulaire.id])
  return (
    <CarteDocument modele={formulaire} etiquette={statutFormulaire(formulaire)} lien={lienFormulaire(formulaire)}
      miniature={<PageFormulaire contenu={formulaire.contenu} nom={formulaire.nom} variables={formulaire.variables} />}>
      <div className="mod-modele-actions">
        {peutRetablirOrigine(formulaire) && (
          <button type="button" className="mod-retablir" onClick={() => setRetablir(true)}>Rétablir le modèle d’origine</button>
        )}
        {peutSupprimer(formulaire) && (
          <button type="button" className="mod-retablir mod-supprimer" onClick={demanderSuppression}>Supprimer</button>
        )}
        <button type="button" className="btn btn-line btn-sm" onClick={() => setDupliquer(true)}>Dupliquer</button>
      </div>
      {dupliquer && (
        <FenetreDupliquer modele={formulaire} mot={formulaire.type === 'QUIZ' ? 'quiz' : 'questionnaire'} charger={charger}
          lienCreation={(formation) => lienNouvelleCopie(formation, formulaire.id)} onFermer={() => setDupliquer(false)} />
      )}
      {retablir && (
        <ConfirmerRetablirOrigine formulaire={formulaire} onAnnuler={() => setRetablir(false)}
          onRetabli={(retabli) => { setRetablir(false); setFormulaire(retabli); toast(MESSAGE_ORIGINE_RETABLIE) }} />
      )}
      {supprimer && (
        <ConfirmerSupprimerFormulaire formulaire={formulaire} onAnnuler={() => setSupprimer(false)}
          onTermine={(message, supprime) => { setSupprimer(false); toast(message); if (supprime) onSupprime(formulaire.id) }} />
      )}
    </CarteDocument>
  )
}

// SCRUM-235 (maquette SCRUM-235-2, RG41) : rubrique Quiz vide : deux grandes cartes, sans autre texte
function QuizVide({ onImporter }) {
  const navigate = useNavigate()
  return (
    <div className="frm-depart">
      <button type="button" className="frm-depart-carte" onClick={() => navigate(LIEN_NOUVEAU_QUIZ)}>
        <span className="frm-depart-ic" aria-hidden="true"><Icone nom="docplus" taille={22} /></span>
        <b>Créer un quiz</b><span>À partir de zéro</span>
      </button>
      <button type="button" className="frm-depart-carte" onClick={onImporter}>
        <span className="frm-depart-ic" aria-hidden="true"><Icone nom="up" taille={22} /></span>
        <b>Importer mon quiz</b><span>Word ou Excel</span>
      </button>
    </div>
  )
}

// SCRUM-238 : page d'un formulaire « Nouveau » (RG53, RG41)
const LIEN_NOUVEAU_QUESTIONNAIRE = `${LIEN_QUESTIONNAIRES}/nouveau`
const LIEN_NOUVEAU_QUIZ = `${LIEN_QUIZ}/nouveau`

const chargerQuestionnaires = () => listerFormulaires('QUESTIONNAIRE')
const chargerQuiz = () => listerFormulaires('QUIZ')

// SCRUM-235 : rubriques Questionnaires (les 8 questionnaires fournis puis ceux de l'organisme, aucun bouton en haut,
// RG53) et Quiz (RG41 : « Importer mon quiz » et « Créer un quiz » en haut à droite s'il y a des quiz)
function RubriqueFormulaires({ titre, charger, quiz = false }) {
  const navigate = useNavigate()
  const { donnee, erreur } = useChargement(charger)
  const [importer, setImporter] = useState(false) // SCRUM-242 : fenêtre « Importer un quiz »
  const [supprimes, setSupprimes] = useState([]) // SCRUM-243 : cartes supprimées (sans recharger la liste)
  if (!donnee) {
    return <DossierModeles titre={titre}><PageEnChargement erreur={erreur} texte="Chargement…" /></DossierModeles>
  }
  const formulaires = donnee.formulaires.filter((f) => !supprimes.includes(f.id))
  const supprime = (id) => setSupprimes((s) => [...s, id])
  return (
    <DossierModeles titre={titre} actions={quiz && formulaires.length > 0 && (
      <>
        <button type="button" className="btn btn-line" onClick={() => setImporter(true)}>
          <Icone nom="up" taille={14} /> Importer mon quiz
        </button>
        <button type="button" className="btn btn-primary" onClick={() => navigate(LIEN_NOUVEAU_QUIZ)}>Créer un quiz</button>
      </>
    )}>
      {quiz && formulaires.length === 0
        ? <QuizVide onImporter={() => setImporter(true)} />
        : <div className="mod-grille">{formulaires.map((f) => <CarteFormulaire key={f.id} formulaire={f} onSupprime={supprime} />)}</div>}
      {importer && <FenetreImporterQuiz onFermer={() => setImporter(false)} />}
    </DossierModeles>
  )
}

export const RubriqueQuestionnaires = () => <RubriqueFormulaires titre="Questionnaires" charger={chargerQuestionnaires} />
export const RubriqueQuiz = () => <RubriqueFormulaires titre="Quiz" charger={chargerQuiz} quiz />

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`

// En-tête (RG45) : nombre de questions ; quiz : total des points (RG56) et seuil de réussite (RG57 : 70 % par défaut)
function resumeFormulaire({ type, contenu, parametres }) {
  const questions = nombreQuestions(contenu)
  if (type !== 'QUIZ') return pluriel(questions, 'question')
  return `${pluriel(questions, 'question')} · ${pluriel(totalPoints(contenu), 'point')} · réussite à ${parametres?.seuil ?? 70} %`
}

// SCRUM-239 (maquette SCRUM-239-2, RG57) : « Paramètres du quiz », décidés par l'organisme pour chaque quiz
const CHAMPS_PARAMETRES = [['seuil', 'Seuil de réussite (%)'], ['tentatives', 'Nombre de tentatives'],
  ['acquis', '« Acquis » à partir de (%)'], ['en_cours', '« En cours d\'acquisition » à partir de (%)']]
const INTERRUPTEURS_PARAMETRES = [['melange', 'Mélanger les questions'], ['correction', 'Afficher la correction à la fin']]

function ParametresQuiz({ parametres, onChanger }) {
  return (
    <section className="pv frm-parametres" aria-labelledby="frm-parametres-titre">
      <h2 id="frm-parametres-titre">Paramètres du quiz</h2>
      {CHAMPS_PARAMETRES.map(([cle, libelle]) => (
        <label key={cle} className="frm-champ">
          {libelle}
          <input type="number" min={cle === 'tentatives' ? 1 : 0} max={cle === 'tentatives' ? undefined : 100}
            value={parametres[cle] ?? ''} onChange={(e) => onChanger(cle, e.target.value === '' ? '' : Number(e.target.value))} />
        </label>
      ))}
      {INTERRUPTEURS_PARAMETRES.map(([cle, libelle]) => (
        <label key={cle} className="pm-obligatoire">
          <input type="checkbox" role="switch" checked={Boolean(parametres[cle])} onChange={(e) => onChanger(cle, e.target.checked)} />
          <span aria-hidden="true" />{libelle}
        </label>
      ))}
    </section>
  )
}

// SCRUM-237 (maquette SCRUM-237-1, RG46) : panneau de droite, comme pour les documents types : import (SCRUM-242),
// « Ajouter une question » (un bouton par type), « Variables » (cliquer dans un texte puis sur une variable)
// SCRUM-311 (RG1) : `carteIa` : « ✦ Générer avec l'IA » au-dessus de « Importer mon quiz » (Nouveau quiz)
function PanneauFormulaire({ quiz, catalogue, parametres, importe, onAjouter, onInserer, onParametre, carteIa = null }) {
  const mot = quiz ? 'quiz' : 'questionnaire'
  return (
    <aside className="frm-panneau" aria-label={`Outils de modification du ${mot}`}>
      {carteIa}
      <PanneauImport quiz={quiz} {...importe} />
      <section className="pv" aria-labelledby="frm-ajouter-titre">
        <h2 id="frm-ajouter-titre">Ajouter une question</h2>
        <div className="frm-types">
          {(quiz ? TYPES_QUIZ : TYPES_QUESTIONNAIRE).map(([type, libelle]) => (
            <button key={type} type="button" className="frm-type" onMouseDown={(e) => e.preventDefault()}
              onClick={() => onAjouter(type)}>{libelle}</button>
          ))}
        </div>
      </section>
      {quiz && <ParametresQuiz parametres={parametres || {}} onChanger={onParametre} />}
      <div onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault() }}>
        <PanneauVariables variables={catalogue.filter((v) => CATEGORIES_VARIABLES.includes(v.categorie))} onInserer={onInserer} />
      </div>
    </aside>
  )
}

// SCRUM-311 : fenêtre « Générer un quiz avec l'IA » et « Remplacer les questions actuelles ? » du Nouveau quiz
function IaDuQuiz({ quizIa }) {
  return (
    <>
      {quizIa.fenetre && <FenetreQuizIa formationInitiale={quizIa.initiale} onQuiz={quizIa.recevoir} onFermer={quizIa.fermer} />}
      {quizIa.aRemplacer && (
        <ConfirmDialog titre="Remplacer les questions actuelles ?" texte="Les questions déjà saisies seront remplacées par celles proposées par l’IA."
          action="Remplacer" icone="etincelles" onOk={quizIa.remplacer} onAnnuler={quizIa.annulerRemplacement} />
      )}
    </>
  )
}

// RG46 ter : titre modifiable seulement pour un formulaire nouveau, créé ou importé sans modèle d'origine (RG-M31 :
// ou créé à partir de zéro pour une formation)
function titreFormulaireModifiable(formulaire, creePourFormation) {
  return !formulaire.code_origine && (['NOUVEAU', 'CREE', 'IMPORTE'].includes(formulaire.statut) || creePourFormation)
}

// RG53 ter : texte de la fenêtre « Quitter sans enregistrer ? » selon ce qui est quitté et ce qui s'ouvre
// (fonction à part : complexité SonarQube de la page)
function texteQuitterFormulaire({ versNouveau, nouveau, nouvelleCopie, mot }) {
  if (versNouveau) return `Vos modifications seront perdues. Un nouveau ${mot} vide va s’ouvrir.`
  if (nouveau) return `Le ${mot} ne sera pas créé.`
  if (nouvelleCopie) return 'Le modèle de la formation ne sera pas créé.'
  return 'Vos modifications seront perdues.'
}

// SCRUM-236 / 237 (maquettes SCRUM-236-1/2, SCRUM-237-1/2, RG45 à RG52) : page d'un questionnaire ou d'un quiz, telle
// que le répondant la verra et directement modifiable. En haut : nom, statut (« Modèle d'origine » affiché ici, pas sur
// les cartes), nombre de questions, « Modifications non enregistrées », « Voir le modèle d'origine » (questionnaire
// fourni), « Enregistrer ». « + Ajouter une partie » et « Aperçu avec des données d'exemple » (variables remplacées par
// les exemples de la table Variable, rien n'est modifiable) au-dessus de la page. RG47 : rien n'est enregistré avant
// « Enregistrer » ; quitter avec des modifications demande confirmation (SCRUM-244). « + Créer un … » (SCRUM-238).
// Quiz (SCRUM-239) : bonnes réponses, points et objectif sur la page, « Paramètres du quiz » dans le panneau.
function PageDuFormulaire({ formulaire: initial, catalogue, importInitial = null }) {
  const toast = useToast()
  const navigate = useNavigate()
  const [formulaire, setFormulaire] = useState(initial)
  const [contenu, setContenu] = useState(initial.contenu)
  const [nom, setNom] = useState(initial.nom)
  const [parametres, setParametres] = useState(initial.parametres)
  const [modifie, setModifie] = useState(Boolean(importInitial))
  // SCRUM-242 (RG69, RG72) : fichier importé (panneau : nom et « Remplacer le fichier »), import à enregistrer avec
  // « Enregistrer » (statut « Mon questionnaire / Mon quiz ») et bandeau après l'import
  const [fichierImporte, setFichierImporte] = useState(importInitial?.fichier
    ?? (['IMPORTE', 'FORMATION'].includes(initial.statut) ? initial.nom_fichier_importe : null))
  const [importAEnregistrer, setImportAEnregistrer] = useState(importInitial?.fichier ?? null)
  const [bandeau, setBandeau] = useState(importInitial)
  const [afficherErreurs, setAfficherErreurs] = useState(false)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const [apercu, setApercu] = useState(false)
  const [fenetreOrigine, setFenetreOrigine] = useState(false)
  const { bloqueur, autoriser } = useProtectionQuitter(modifie)
  // Question où se trouve le curseur et dernier texte cliqué (panneau de droite)
  const position = useRef(null)
  const dernierChamp = useRef(null)
  const quiz = formulaire.type === 'QUIZ'
  const mot = quiz ? 'quiz' : 'questionnaire'
  // SCRUM-240 (RG45) : copie propre à une formation, même présentation, avec le nom de la formation à côté du titre ;
  // `nouvelleCopie` : pas encore enregistrée (créée à « Enregistrer », RG35)
  const copie = Boolean(formulaire.formation)
  const nouvelleCopie = copie && formulaire.id === null
  const [fenetreBibliotheque, setFenetreBibliotheque] = useState(false)
  const [confirmerRetablir, setConfirmerRetablir] = useState(false)
  let rubrique = quiz ? { libelle: 'Quiz', lien: LIEN_QUIZ } : { libelle: 'Questionnaires', lien: LIEN_QUESTIONNAIRES }
  if (copie) rubrique = { libelle: formulaire.formation.intitule, lien: lienDossier(formulaire.formation.id) }
  const lienNouveau = quiz ? LIEN_NOUVEAU_QUIZ : LIEN_NOUVEAU_QUESTIONNAIRE
  // SCRUM-238 : formulaire pas encore enregistré (gardé dans le navigateur jusqu'à « Enregistrer », RG47)
  const nouveau = formulaire.statut === 'NOUVEAU'
  // RG-M31 : questionnaire ou quiz créé à partir de zéro pour la formation : pas de formulaire de la Bibliothèque
  const creePourFormation = copie && (nouveau || Boolean(formulaire.cree))
  const exemples = Object.fromEntries(catalogue.filter((v) => v.exemple).map((v) => [v.code, v.exemple]))
  const titreModifiable = titreFormulaireModifiable(formulaire, creePourFormation)
  const texteQuitter = texteQuitterFormulaire({ versNouveau: bloqueur.location?.pathname === lienNouveau, nouveau, nouvelleCopie, mot })
  // RG61 : « Rétablir le questionnaire de la Bibliothèque » seulement pour une copie enregistrée et différente
  const copieDifferente = copie && !nouvelleCopie && (modifie || formulaire.different)
  // SCRUM-311 : générer un nouveau quiz avec l'IA (« ✨ Préparer le quiz » : formation choisie d'avance)
  const location = useLocation()
  const iaActive = useIaActive()
  const quizIaPossible = quiz && nouveau && !copie
  const quizIa = useQuizIa({ contenu, initiale: quizIaPossible ? location.state?.quizIa?.formation ?? null : null, appliquer: (q) => {
    changer({ introduction: q.introduction, sections: q.sections }); setNom(q.nom); position.current = null
  } })

  // RG61 (comme RG19) : après confirmation, la copie reprend le contenu de la Bibliothèque ; on reste sur la page,
  // sans modification en attente. SCRUM-241 (RG45, RG62) : idem pour « Rétablir le modèle d'origine » ; le contenu
  // rétabli devient la dernière version enregistrée (« ← Retour » quitte sans fenêtre)
  function retablie(resultat, message) {
    setFormulaire(resultat)
    setContenu(resultat.contenu)
    setNom(resultat.nom)
    setParametres(resultat.parametres)
    setModifie(false)
    setAfficherErreurs(false)
    setErreur(null)
    setConfirmerRetablir(false)
    setFenetreOrigine(false)
    setFichierImporte(resultat.statut === 'FORMATION' ? resultat.nom_fichier_importe : null)
    setImportAEnregistrer(null)
    setBandeau(null)
    toast(message)
  }

  // SCRUM-242 : le formulaire détecté remplace parties, questions et introduction (RG69) ; rien n'est enregistré
  function importe(resultat) {
    const { contenu: nouveau, nom: titre } = appliquerImport({ contenu, nom }, resultat)
    setContenu(nouveau)
    setNom(titre)
    setModifie(true)
    setAfficherErreurs(false)
    setErreur(null)
    setFichierImporte(resultat.nom_fichier)
    setImportAEnregistrer(resultat.nom_fichier)
    setBandeau({ fichier: resultat.nom_fichier, nombre: resultat.nombre_questions })
    position.current = null
  }
  const importFichier = useImportFormulaire(formulaire.type, importe)

  function changer(nouveau) {
    setContenu(nouveau)
    setModifie(true)
  }
  // Après un ajout : le curseur dans le nouveau texte, une fois la page affichée
  const placerCurseur = (selecteur) => setTimeout(() => document.querySelector(selecteur)?.focus(), 0)

  function ajouterQuestionDuType(type) {
    const { contenu: nouveau, position: ajoutee } = ajouterQuestion(contenu, position.current, type)
    changer(nouveau)
    position.current = ajoutee
    placerCurseur(`textarea[aria-label="Question ${numeroQuestion(nouveau, ajoutee)}"]`)
  }

  function ajouterUnePartie() {
    const nouveau = ajouterPartie(contenu)
    changer(nouveau)
    position.current = { s: nouveau.sections.length - 1, q: 0 }
    placerCurseur(`input[aria-label="Titre de la partie ${nouveau.sections.length}"]`)
  }

  // RG52 : la variable {{code}} est insérée à l'endroit du curseur, dans le dernier texte cliqué
  function insererUneVariable(code) {
    const cible = dernierChamp.current
    if (!cible || !document.body.contains(cible.champ)) {
      toast('Cliquez d’abord dans un texte.')
      return
    }
    const { champ, chemin } = cible
    const { valeur, curseur } = insererVariable(champ.value, champ.selectionStart ?? champ.value.length,
      champ.selectionEnd ?? champ.value.length, code)
    changer(modifier(contenu, chemin, valeur))
    setTimeout(() => { champ.focus(); champ.setSelectionRange(curseur, curseur) }, 0)
  }

  async function enregistrer() {
    setErreur(null)
    // SCRUM-311 (RG7) : les questions proposées par l'IA sont relues avant l'enregistrement
    if (quizIa.aRelire) { toast(MESSAGE_A_RELIRE); return }
    const refus = controler({ nom, type: formulaire.type, contenu, parametres })
    if (refus) {
      setAfficherErreurs(true)
      setErreur(refus)
      return
    }
    setEnvoi(true)
    try {
      if (nouveau && copie) {
        // RG-M33 : créé pour la formation au premier « Enregistrer », puis visible dans son dossier
        const cree = await creerElementFormation(formulaire.formation.id, { type: formulaire.type, depart: 'ZERO', nom, contenu, parametres })
        toast(messageElementCree(cree.nom, formulaire.formation.intitule))
        autoriser()
        void navigate(rubrique.lien)
        return
      }
      if (nouveau) {
        // RG47 : un nouveau formulaire enregistré ramène à la liste, où sa carte porte « Créé par vous »
        const cree = await creerFormulaire(formulaire.type, { nom, contenu, parametres, nomFichierImporte: importAEnregistrer })
        toast(quizIa.origine ? MESSAGE_QUIZ_ENREGISTRE : `${quiz ? 'Quiz' : 'Questionnaire'} « ${cree.nom} » créé.`)
        autoriser()
        navigate(rubrique.lien)
        return
      }
      if (nouvelleCopie) {
        // SCRUM-240 (RG35) : la copie est créée ; retour sur la Bibliothèque, où la tuile de la formation apparaît
        await creerCopie(formulaire.formation.id, formulaire.bibliotheque_id, { contenu, parametres })
        toast(messageCreationFormation(formulaire.formation.intitule))
        autoriser()
        navigate(LIEN_BIBLIOTHEQUE)
        return
      }
      const enregistre = await enregistrerFormulaire(formulaire.id, { nom, contenu, parametres, nomFichierImporte: importAEnregistrer })
      setImportAEnregistrer(null)
      setFormulaire(enregistre)
      setContenu(enregistre.contenu)
      setNom(enregistre.nom)
      setParametres(enregistre.parametres)
      setModifie(false)
      setAfficherErreurs(false)
      // SCRUM-240 (RG59) : le message cite les formations qui gardent leur propre copie
      toast(messageEnregistrementFormulaire(enregistre))
    } catch (e) {
      setAfficherErreurs(true)
      setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <div className="wrap modeles">
      <FilAriane retour={rubrique.lien} etapes={[BIBLIOTHEQUE, rubrique, { libelle: formulaire.nom }]} />
      <div className="mod-entete">
        <div className="frm-titre">
          <h1>{nom || formulaire.nom}{copie && <span className="mod-formation-pastille">{formulaire.formation.intitule}</span>}</h1>
          <p className="frm-meta">
            <span className={`mod-statut-pastille mod-statut-${formulaire.statut.toLowerCase()}`}>
              {statutFormulaire(formulaire) || STATUTS.ORIGINE}
            </span>
            <span>{resumeFormulaire({ ...formulaire, contenu, parametres })}</span>
            {modifie && <span className="frm-non-enregistre">Modifications non enregistrées</span>}
          </p>
        </div>
        <div className="mod-actions">
          {formulaire.code_origine
            && <button type="button" className="btn btn-line" onClick={() => setFenetreOrigine(true)}>Voir le modèle d’origine</button>}
          {copie && !creePourFormation && (
            <button type="button" className="btn btn-line" onClick={() => setFenetreBibliotheque(true)}>
              Voir le {quiz ? 'quiz' : 'questionnaire'} de la Bibliothèque
            </button>
          )}
          {!nouveau && (
            <button type="button" className="btn btn-line" onClick={() => navigate(lienNouveau)}>
              <Icone nom="plus" taille={14} /> Créer un {mot}
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={enregistrer} disabled={envoi}>Enregistrer</button>
        </div>
        {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      </div>
      {bandeau && <BandeauImport fichier={bandeau.fichier} nombre={bandeau.nombre} onFermer={() => setBandeau(null)} />}
      {quizIa.origine && <BandeauQuizIa contenu={contenu} origine={quizIa.origine} onToutGarder={() => changer(quizIa.toutGarder())} />}
      <div className="frm-edition">
        <div className="frm-colonne">
          <div className="frm-outils" role="toolbar" aria-label={`Outils du ${quiz ? 'quiz' : 'questionnaire'}`}>
            <button type="button" className="btn btn-line btn-sm" onClick={ajouterUnePartie} disabled={apercu}>
              <Icone nom="plus" taille={14} /> Ajouter une partie
            </button>
            <span className="edt-sep" aria-hidden="true" />
            <label className="edt-apercu-case">
              <input type="checkbox" checked={apercu} onChange={(e) => setApercu(e.target.checked)} />
              Aperçu avec des données d’exemple
            </label>
          </div>
          <div className="frm-feuille">
            {apercu
              ? <PageFormulaire contenu={contenu} nom={nom} variables={catalogue} mode="apercu" exemples={exemples}
                  libelle={`${nom} (aperçu)`} />
              : <PageFormulaire contenu={contenu} nom={nom} mode="modification" titreModifiable={titreModifiable}
                  selectionnerTitre={nouveau} quiz={quiz}
                  afficherErreurs={afficherErreurs} onContenu={changer}
                  onNom={(valeur) => { setNom(valeur); setModifie(true) }}
                  onPosition={(p) => { position.current = p }}
                  onChamp={(chemin, champ) => { dernierChamp.current = { chemin, champ } }} />}
          </div>
        </div>
        {!apercu && (
          <PanneauFormulaire quiz={quiz} catalogue={catalogue} parametres={parametres} onAjouter={ajouterQuestionDuType}
            importe={{ fichierImporte, envoi: importFichier.envoi, erreur: importFichier.erreur, onFichier: importFichier.importer }}
            onInserer={insererUneVariable} onParametre={(cle, valeur) => { setParametres((p) => ({ ...p, [cle]: valeur })); setModifie(true) }}
            carteIa={quizIaPossible && iaActive ? <CarteQuizIa onOuvrir={quizIa.ouvrir} /> : null} />
        )}
      </div>
      {quizIaPossible && <IaDuQuiz quizIa={quizIa} />}
      {fenetreOrigine && (
        <OrigineFormulaire formulaire={formulaire} onFermer={() => setFenetreOrigine(false)}
          onRetabli={(resultat) => retablie(resultat, MESSAGE_ORIGINE_RETABLIE)} />
      )}
      {fenetreBibliotheque && (
        <FenetreBibliothequeFormulaire formulaire={formulaire} onFermer={() => setFenetreBibliotheque(false)}
          onRetablir={copieDifferente ? () => { setFenetreBibliotheque(false); setConfirmerRetablir(true) } : null} />
      )}
      {confirmerRetablir && (
        <ConfirmerRetablirCopie formation={formulaire.formation} copie={formulaire} onAnnuler={() => setConfirmerRetablir(false)}
          onRetabli={(resultat) => retablie(resultat, messageCopieRetablie(formulaire.type, formulaire.formation.intitule))} />
      )}
      {bloqueur.state === 'blocked' && (
        <ConfirmerQuitter texte={texteQuitter} onContinuer={() => bloqueur.reset()}
          onQuitter={() => bloqueur.proceed()} />
      )}
    </div>
  )
}

// SCRUM-240 (RG35, RG59) : page d'une nouvelle copie propre à une formation, gardée dans le navigateur jusqu'à
// « Enregistrer » : le formulaire de la Bibliothèque tel qu'il est maintenant (RG17) ; la formation doit être encore
// sans copie de ce formulaire (RG16)
export function NouvelleCopie() {
  const { formation: idFormation, source } = useParams()
  const charger = useCallback(() => Promise.all([obtenirFormulaire(source), listerVariables(),
    formationsPourDuplicationFormulaire(source)]), [source])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement…" />
  const [bibliotheque, catalogue, { disponibles, deja_crees: dejaCrees }] = donnee
  const formation = disponibles.find((f) => String(f.id) === idFormation)
  if (!formation) {
    const message = dejaCrees.some((f) => String(f.id) === idFormation)
      ? 'Cette formation a déjà sa copie de ce formulaire.'
      : 'Formation introuvable.'
    return <PageEnChargement erreur={new Error(message)} texte="" />
  }
  const brouillon = { ...bibliotheque, id: null, code_origine: null, statut: 'FORMATION', formation,
    bibliotheque_id: bibliotheque.id, different: false }
  return <PageDuFormulaire key={`copie-${formation.id}-${source}`} formulaire={brouillon} catalogue={catalogue} />
}

// SCRUM-238 : page d'un nouveau questionnaire ou quiz (rien n'est créé avant « Enregistrer ») et les exemples de l'aperçu
const chargerVariables = () => listerVariables()
// SCRUM-242 (RG69) : depuis la fenêtre « Importer un quiz », la page s'ouvre avec le quiz détecté, pas encore enregistré
export function NouveauFormulaire({ type }) {
  const { donnee, erreur } = useChargement(chargerVariables)
  const location = useLocation()
  const importeDepuisFenetre = location.state?.importe
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement…" />
  let formulaire = nouveauFormulaire(type)
  let importInitial = null
  if (importeDepuisFenetre) {
    formulaire = { ...formulaire, ...appliquerImport(formulaire, importeDepuisFenetre) }
    importInitial = { fichier: importeDepuisFenetre.nom_fichier, nombre: importeDepuisFenetre.nombre_questions }
  }
  return <PageDuFormulaire key={`nouveau-${type}-${location.key}`} formulaire={formulaire} catalogue={donnee}
    importInitial={importInitial} />
}

// La page et les exemples de l'aperçu (GET /variables/), chargés ensemble
export function FormulaireOuvert() {
  const { id } = useParams()
  const charger = useCallback(() => Promise.all([obtenirFormulaire(id), listerVariables()]), [id])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du questionnaire…" />
  const [formulaire, catalogue] = donnee
  return <PageDuFormulaire key={formulaire.id} formulaire={formulaire} catalogue={catalogue} />
}

function CarteModele({ modele: initial }) {
  const navigate = useNavigate()
  const [modele, setModele] = useState(initial)
  const [fenetre, setFenetre] = useState(false)
  const [dupliquer, setDupliquer] = useState(false)
  const lien = lienDocumentType(modele.type)
  return (
    <CarteDocument modele={modele} lien={lien}>
      {/* SCRUM-249 : le document type a ses zones de signature */}
      {modele.signature && <span className="mod-statut-pastille mod-a-signer">À signer</span>}
      <div className="mod-modele-actions">
        {modele.statut !== 'ORIGINE'
          && <button type="button" className="mod-retablir" onClick={() => setFenetre(true)}>Rétablir le modèle d’origine</button>}
        <button type="button" className="btn btn-line btn-sm" onClick={() => setDupliquer(true)}>Dupliquer</button>
      </div>
      {fenetre && (
        <FenetreOrigine modele={modele} onFermer={() => setFenetre(false)} onPersonnaliser={() => navigate(lien)}
          onRetabli={(retabli) => { setModele(retabli); setFenetre(false) }} />
      )}
      {dupliquer && <FenetreDupliquer modele={modele} onFermer={() => setDupliquer(false)} />}
    </CarteDocument>
  )
}

// SCRUM-211/212 : les 4 cartes (plus de message orange « Pensez à remplir… » : l'organisme renseigne ses
// informations à sa première connexion)
export function ModelesGeneriques() {
  const { donnee, erreur } = useChargement(chargerListe)
  return (
    <DossierModeles titre="Documents types">
      {donnee
        ? <div className="mod-grille">
            {donnee.modeles.map((m) => <CarteModele key={m.type} modele={m} />)}
          </div>
        : <PageEnChargement erreur={erreur} texte="Chargement des modèles…" />}
    </DossierModeles>
  )
}

// SCRUM-213 (maquettes SCRUM-213-1/2) : le modèle générique dans l'éditeur. RG8 : rien n'est envoyé avant
// « Enregistrer » ; « ← Retour » quitte sans rien envoyer. RG3 : seul le modèle générique du compte est écrit.
// SCRUM-217 : « Voir le modèle d'origine » ouvre la fenêtre du modèle d'origine ; après rétablissement, l'éditeur
// affiche le modèle d'origine (modifications non enregistrées perdues : l'utilisateur a confirmé).
// SCRUM-218 (maquette SCRUM-218-2) : avec `formation`, l'éditeur prépare le nouveau modèle de cette formation à partir
// du modèle générique : bandeau, rien n'est créé avant « Enregistrer » (RG8), « ← Retour » ne crée rien.
// SCRUM-215 : guide affiché après un import Word (maquette SCRUM-215-1), fermé par « J'ai compris »
function GuideImport({ onFermer }) {
  return (
    <section className="mod-guide" aria-labelledby="mod-guide-titre">
      <div>
        <h2 id="mod-guide-titre">Votre document est importé. Dernière étape : indiquez les informations qui changent.</h2>
        <p>Votre fichier contient les informations d’un seul apprenant (nom, entreprise, dates…). Remplacez-les par les variables à droite : elles seront remplies automatiquement pour chaque apprenant.</p>
        <ol>
          <li><b>Sélectionnez</b> une information dans le document, par exemple « Camille ».</li>
          <li><b>Cliquez</b> sur la variable correspondante à droite, par exemple « Prénom ».</li>
          <li><b>Vérifiez</b> avec l’aperçu, puis <b>enregistrez</b>.</li>
        </ol>
      </div>
      <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>J’ai compris</button>
    </section>
  )
}

// Phrase sous le titre de l'éditeur : modèle générique, nouveau modèle de la formation ou modèle de la formation
function EditeurModeleGenerique({ modele, catalogue, formation = null, nouveau = false }) {
  const toast = useToast()
  const navigate = useNavigate()
  const contenu = useRef(modele.contenu)
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  // SCRUM-215 : document affiché (remplacé par un import, l'éditeur est alors rouvert avec une nouvelle clé),
  // nom du fichier importé (encadré « Document importé ») et import à enregistrer avec « Enregistrer » (RG8)
  const [affiche, setAffiche] = useState({ contenu: modele.contenu, cle: 0 })
  const [fichierImporte, setFichierImporte] = useState(
    modele.statut === 'IMPORTE' || modele.statut === 'FORMATION' ? modele.nom_fichier_importe : null)
  const [importAEnregistrer, setImportAEnregistrer] = useState(null)
  const [guide, setGuide] = useState(false)
  // Refus d'un import (format, taille, fichier illisible) : affiché sous le bouton d'import, pas en haut de la page
  const [erreurImport, setErreurImport] = useState(null)
  // SCRUM-216 : le Word téléchargé est la dernière version ENREGISTRÉE ; modifications ou import pas encore
  // enregistrés -> fenêtre de confirmation avant de télécharger
  const [nonEnregistre, setNonEnregistre] = useState(false)
  const [confirmerExport, setConfirmerExport] = useState(false)
  const [telechargement, setTelechargement] = useState(false)
  // SCRUM-217 : dernière version enregistrée (statut, document importé) pour la fenêtre du modèle d'origine
  const [enregistre, setEnregistre] = useState(modele)
  const [variables, setVariables] = useState(modele.variables)
  // Fenêtre ouverte : { maVersion } = le document affiché dans l'éditeur au moment de l'ouverture
  const [fenetreOrigine, setFenetreOrigine] = useState(null)
  // SCRUM-219 : modèle de la formation déjà enregistré (et pas le nouveau de SCRUM-218)
  const deLaFormation = formation && !nouveau
  const dossier = formation && lienDossier(formation.id)
  // RG-M31 : document créé à partir de zéro pour la formation (pas de document type ni de modèle d'origine)
  const cree = modele.origine === 'CREE'
  const [fenetreGenerique, setFenetreGenerique] = useState(false)
  // SCRUM-244 (RG8) : quitter avec des modifications non enregistrées (texte, import Word) demande confirmation
  const { bloqueur, autoriser } = useProtectionQuitter(nonEnregistre)
  // SCRUM-247 (RG39, RG18 bis) : « Rétablir le document type » dans la fenêtre si le document affiché en diffère
  const [confirmerRetablir, setConfirmerRetablir] = useState(false)
  const differentDuGenerique = nonEnregistre || enregistre.identique_generique === false
  // SCRUM-249 : carte « Signature électronique » sur un document à signer : document type et, depuis l'évolution
  // SCRUM-249/262, modèle de la formation (nouvelle copie comprise) ; { reglage, actif } : actif = zones dans le
  // document ; enregistré avec « Enregistrer » (champ signature), sans toucher au document type.
  // RG-M32 : document créé avec « Ce document doit être signé » (il a alors une signature)
  const signable = (!cree && estSignable(modele.type)) || (cree && Boolean(modele.signature))
  const [signature, setSignature] = useState(() => ({ reglage: reglageInitial(modele.type, modele.signature),
    actif: Boolean(modele.signature) }))
  // SCRUM-262 : « Ajouter la signature » de la fenêtre « Envoyer pour signature » ouvre la carte du document
  const [ouvrirCarte, setOuvrirCarte] = useState(0)

  function importe({ contenu: html, nomFichier }) {
    contenu.current = html
    setAffiche((d) => ({ contenu: html, cle: d.cle + 1 }))
    setFichierImporte(nomFichier)
    setImportAEnregistrer(nomFichier)
    setGuide(true)
    setNonEnregistre(true)
    setSignature((s) => ({ ...s, actif: false })) // SCRUM-249 : le document importé n'a pas de zones de signature
  }

  const boutonImport = (libelle, className) => (
    // Document créé (sans type) : la conversion du Word ne dépend pas du type, celui du programme sert d'adresse
    <BoutonImportWord libelle={libelle} className={className} importer={(fichier) => importerWord(modele.type || 'PROGRAMME', fichier)}
      onImporte={importe} onErreur={setErreurImport} />
  )

  async function telecharger() {
    setConfirmerExport(false)
    setTelechargement(true)
    setErreur(null)
    try {
      let adresse = deLaFormation ? adresseExportWordFormation(formation.id, modele.type) : adresseExportWord(modele.type)
      if (cree) adresse = adresseExportWordDocumentFormation(formation.id, modele.id)
      await telechargerWord(adresse, nomFichierWord(modele.nom))
    } catch (e) {
      setErreur(e.message)
    } finally {
      setTelechargement(false)
    }
  }

  async function enregistrer() {
    setEnvoi(true)
    setErreur(null)
    const aEnregistrer = signature.actif ? signature.reglage : null
    try {
      if (cree) {
        await enregistrerDocumentCree(aEnregistrer)
        return
      }
      if (nouveau) {
        // RG17 : le modèle de la formation part du document affiché (document type, « Mon document » compris) ;
        // RG35 : retour sur la Bibliothèque, où la tuile de la formation apparaît
        await creerModeleFormation(formation.id, modele.type, contenu.current, fichierImporte,
          signable ? aEnregistrer : undefined)
        toast(messageCreationFormation(formation.intitule))
        autoriser()
        navigate(LIEN_BIBLIOTHEQUE)
        return
      }
      if (deLaFormation) {
        setEnregistre(await enregistrerModeleFormation(formation.id, modele.type, contenu.current, importAEnregistrer,
          signable ? aEnregistrer : undefined))
        toast(messageEnregistrementFormation(formation.intitule))
        setImportAEnregistrer(null)
        setNonEnregistre(false)
        return
      }
      const resultat = await enregistrerModele(modele.type, contenu.current, importAEnregistrer,
        signable ? aEnregistrer : undefined)
      setEnregistre(resultat)
      toast(messageEnregistrement(resultat))
      setImportAEnregistrer(null)
      setNonEnregistre(false)
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }

  // RG-M33 : un document créé à partir de zéro est créé au premier « Enregistrer », puis visible dans le dossier ;
  // ensuite, il est enregistré avec sa signature (RG-M32)
  async function enregistrerDocumentCree(aEnregistrer) {
    if (nouveau) {
      // SCRUM-267 : copie nommée de la feuille d'émargement (« À partir de la Bibliothèque »)
      const depart = modele.type === FEUILLE_EMARGEMENT ? { depart: 'BIBLIOTHEQUE', modele: FEUILLE_EMARGEMENT } : { depart: 'ZERO' }
      await creerElementFormation(formation.id, { type: 'DOCUMENT', ...depart, nom: modele.nom, contenu: contenu.current,
        signature: signable ? aEnregistrer : null, nom_fichier_importe: fichierImporte })
      toast(messageElementCree(modele.nom, formation.intitule))
      autoriser()
      void navigate(dossier)
      return
    }
    setEnregistre(await enregistrerDocumentFormation(formation.id, modele.id, contenu.current, importAEnregistrer,
      signable ? aEnregistrer : undefined))
    toast(messageEnregistrementFormation(formation.intitule))
    setImportAEnregistrer(null)
    setNonEnregistre(false)
  }

  // Modèle d'origine (ou document type, SCRUM-247) rétabli : l'éditeur repart de ce contenu, sans document importé ni
  // modification en cours
  function retabli(origine) {
    contenu.current = origine.contenu
    setAffiche((d) => ({ contenu: origine.contenu, cle: d.cle + 1 }))
    setVariables(origine.variables)
    setEnregistre(origine)
    setSignature({ reglage: reglageInitial(modele.type, origine.signature), actif: Boolean(origine.signature) })
    setFichierImporte(null)
    setImportAEnregistrer(null)
    setGuide(false)
    setNonEnregistre(false)
    setFenetreOrigine(null)
  }

  return (
    <div className="wrap modeles">
      <FilAriane retour={deLaFormation || cree ? dossier : DOCUMENTS_TYPES.lien} etapes={deLaFormation || cree
        ? [BIBLIOTHEQUE, { libelle: formation.intitule, lien: dossier }, { libelle: modele.nom }]
        : [BIBLIOTHEQUE, DOCUMENTS_TYPES, { libelle: modele.nom }]} />
      <div className="mod-entete">
        <h1>{modele.nom}{formation && <span className="mod-formation-pastille">{formation.intitule}</span>}</h1>
        <div className="mod-actions">
          <button type="button" className="btn btn-line" disabled={telechargement}
            onClick={() => (nonEnregistre ? setConfirmerExport(true) : telecharger())}>
            {telechargement ? 'Téléchargement…' : 'Télécharger en Word'}
          </button>
          {!formation
            && <button type="button" className="btn btn-line" onClick={() => setFenetreOrigine({ maVersion: contenu.current })}>Voir le modèle d’origine</button>}
          {deLaFormation && !cree
            && <button type="button" className="btn btn-line" onClick={() => setFenetreGenerique(true)}>Voir le document type</button>}
          <button type="button" className={classeEnregistrer(modele, nouveau)} onClick={enregistrer} disabled={envoi}>Enregistrer</button>
          <EnvoiSignature modele={modele} formation={formation} nouveau={nouveau} signature={signature} carte={signable}
            onAjouterSignature={() => setOuvrirCarte((n) => n + 1)} />
        </div>
        {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      </div>
      {fenetreGenerique && (
        <FenetreGenerique modele={modele} onFermer={() => setFenetreGenerique(false)}
          onRetablir={differentDuGenerique ? () => { setFenetreGenerique(false); setConfirmerRetablir(true) } : null} />
      )}
      {confirmerRetablir && (
        <ConfirmerRetablirGenerique formation={formation} modele={modele} onAnnuler={() => setConfirmerRetablir(false)}
          onRetabli={(resultat) => {
            retabli(resultat)
            setConfirmerRetablir(false)
            toast(messageGeneriqueRetabli(formation.intitule))
          }} />
      )}
      {bloqueur.state === 'blocked' && (
        <ConfirmerQuitter texte={texteQuitter(nouveau, cree)}
          onContinuer={() => bloqueur.reset()} onQuitter={() => bloqueur.proceed()} />
      )}
      {confirmerExport && (
        <ConfirmDialog titre="Modifications non enregistrées"
          texte="Le fichier Word contiendra la dernière version enregistrée, sans vos modifications. Enregistrez d’abord pour les inclure."
          action="Télécharger quand même" icone="alert" fondIcone="var(--warn-soft)" couleurIcone="var(--warn)"
          onAnnuler={() => setConfirmerExport(false)} onOk={telecharger} />
      )}
      {fenetreOrigine && (
        <FenetreOrigine modele={{ ...modele, ...enregistre, nom: modele.nom, variables }} maVersion={fenetreOrigine.maVersion}
          onFermer={() => setFenetreOrigine(null)} onRetabli={retabli} />
      )}
      {guide && <GuideImport onFermer={() => setGuide(false)} />}
      <EditeurDocument key={affiche.cle} contenu={affiche.contenu} variables={variables} catalogue={catalogue}
        nom={modele.nom} onModification={(html) => { contenu.current = html; setNonEnregistre(true) }}
        avantVariables={signable ? (editor) => (
          <CarteSignature editor={editor} signature={signature} ouvrir={ouvrirCarte}
            onChange={(s) => { setSignature(s); setNonEnregistre(true) }} />
        ) : undefined}
        avantPanneau={(
          <>
            {fichierImporte
              ? (
                <div className="mod-importe">
                  <Icone nom="doc" taille={18} />
                  <p><b>Document importé</b><span title={fichierImporte}>{fichierImporte}</span></p>
                  {boutonImport('Remplacer le fichier', 'mod-word mod-word-petit')}
                </div>
              )
              : boutonImport('Utiliser mon propre document Word', 'mod-word')}
            {erreurImport && <p className="mod-erreur" role="alert">{erreurImport}</p>}
          </>
        )} />
    </div>
  )
}

function texteQuitter(nouveau, cree) {
  if (!nouveau) return 'Vos modifications du document seront perdues.'
  return cree ? 'Le document ne sera pas créé.' : 'Le modèle de la formation ne sera pas créé.'
}

// Le modèle et les variables du panneau (SCRUM-214), chargés ensemble avant d'ouvrir l'éditeur
export function ModeleOuvert() {
  const { type } = useParams()
  const charger = useCallback(() => Promise.all([obtenirModele(type), listerVariables()]), [type])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du modèle…" />
  const [modele, catalogue] = donnee
  return <EditeurModeleGenerique key={modele.type} modele={modele} catalogue={catalogue} />
}

// SCRUM-218 : nouveau modèle de la formation (après « Créer le modèle de la formation ») : le modèle générique, les
// variables et la formation choisie, qui doit être encore sans modèle pour ce document (RG16) ; rien n'est créé ici
export function ModeleFormationNouveau() {
  const { formation: id, type } = useParams()
  const charger = useCallback(() => Promise.all([obtenirModele(type), listerVariables(), formationsPourDuplication(type)]), [type])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du modèle…" />
  const [modele, catalogue, { disponibles, deja_crees: dejaCrees }] = donnee
  const formation = disponibles.find((f) => String(f.id) === id)
  if (!formation) {
    const message = dejaCrees.some((f) => String(f.id) === id)
      ? 'Cette formation a déjà son modèle pour ce document.'
      : 'Formation introuvable.'
    return <PageEnChargement erreur={new Error(message)} texte="" />
  }
  return <EditeurModeleGenerique key={`${modele.type}-${formation.id}`} modele={modele} catalogue={catalogue} formation={formation} nouveau />
}

// SCRUM-240 (prototype unadapt, RG61) : « Rétablir le questionnaire de la Bibliothèque ? » ; « Annuler » ne change
// rien ; sinon la copie reprend le contenu de la Bibliothèque et reste dans le dossier de la formation
// SCRUM-241 (RG45) : « Voir le modèle d'origine » d'une page, puis sa confirmation « Rétablir le modèle d'origine ? »
function OrigineFormulaire({ formulaire, onFermer, onRetabli }) {
  const [confirmer, setConfirmer] = useState(false)
  if (confirmer) return <ConfirmerRetablirOrigine formulaire={formulaire} onAnnuler={onFermer} onRetabli={onRetabli} />
  return <FenetreOrigineFormulaire formulaire={formulaire} onFermer={onFermer} onRetablir={() => setConfirmer(true)} />
}

// SCRUM-241 (maquette SCRUM-241-2, prototype resetform, RG62) : « Rétablir le modèle d'origine ? » ; « Annuler » ne
// change rien ; les copies de formation ne changent pas
// SCRUM-243 (prototype « delform », RG77) : « Supprimer « … » ? » ; après la suppression, « « … » supprimé. » ;
// refus du serveur (utilisé dans une session, ou dupliqué entre-temps) : son message, rien n'est supprimé
function ConfirmerSupprimerFormulaire({ formulaire, onAnnuler, onTermine }) {
  const [envoi, setEnvoi] = useState(false)
  async function confirmer() {
    setEnvoi(true)
    try {
      await supprimerFormulaire(formulaire.id)
      onTermine(messageSupprime(formulaire.nom), true)
    } catch (e) {
      onTermine(e.message, false)
    }
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="mod-fenetre mod-dup" aria-modal="true" aria-labelledby="frm-sup-titre">
        <div className="mod-dup-corps">
          <h2 id="frm-sup-titre">Supprimer « {formulaire.nom} » ?</h2>
          <p>Le {formulaire.type === 'QUIZ' ? 'quiz' : 'questionnaire'} sera supprimé de la Bibliothèque. Cette action est définitive.</p>
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-danger btn-sm" onClick={confirmer} disabled={envoi}>Supprimer</button>
        </footer>
      </dialog>
    </Modal>
  )
}

function ConfirmerRetablirOrigine({ formulaire, onAnnuler, onRetabli }) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  async function retablir() {
    setEnvoi(true)
    setErreur(null)
    try {
      onRetabli(await reinitialiserFormulaire(formulaire.id))
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="mod-fenetre mod-dup" aria-modal="true" aria-labelledby="frm-ro-titre">
        <div className="mod-dup-corps">
          <h2 id="frm-ro-titre">Rétablir le modèle d’origine ?</h2>
          <p>Vos modifications du questionnaire « {formulaire.nom} » seront remplacées par la version fournie par l’application. Les questionnaires déjà dupliqués pour une formation ne changent pas.</p>
          {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={retablir} disabled={envoi}>Rétablir le modèle d’origine</button>
        </footer>
      </dialog>
    </Modal>
  )
}

function ConfirmerRetablirCopie({ formation, copie, onAnnuler, onRetabli }) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  const terme = copie.type === 'QUIZ' ? 'quiz de la Bibliothèque' : 'questionnaire de la Bibliothèque'
  async function retablir() {
    setEnvoi(true)
    setErreur(null)
    try {
      onRetabli(await reinitialiserCopie(formation.id, copie.bibliotheque_id))
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="mod-fenetre mod-dup" aria-modal="true" aria-labelledby="frm-rc-titre">
        <div className="mod-dup-corps">
          <h2 id="frm-rc-titre">Rétablir le {terme} ?</h2>
          <p>Le modèle de la formation « {formation.intitule} » ({copie.nom.toLowerCase()}) sera remplacé par le {terme} actuel. Le modèle reste dans le dossier de la formation. Les documents déjà générés ne sont pas modifiés.</p>
          {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={retablir} disabled={envoi}>Rétablir le {terme}</button>
        </footer>
      </dialog>
    </Modal>
  )
}

// SCRUM-219 (maquette SCRUM-219-3) : « Rétablir le document type ? » ; « Annuler » ne change rien. RG19 (décision BA
// du 2026-11-27) : le contenu est remplacé par le document type actuel, le modèle reste dans le dossier
function ConfirmerRetablirGenerique({ formation, modele, onAnnuler, onRetabli }) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  async function retablir() {
    setEnvoi(true)
    setErreur(null)
    try {
      onRetabli(await retablirGenerique(formation.id, modele.type))
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="mod-fenetre mod-dup" aria-modal="true" aria-labelledby="mod-rg-titre">
        <div className="mod-dup-corps">
          <h2 id="mod-rg-titre">Rétablir le document type ?</h2>
          <p>Le contenu du modèle de la formation « {formation.intitule} » ({modele.nom.toLowerCase()}) sera remplacé par le document type actuel. Le modèle reste dans le dossier de la formation. Les documents déjà générés ne sont pas modifiés.</p>
          {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={retablir} disabled={envoi}>Rétablir le document type</button>
        </footer>
      </dialog>
    </Modal>
  )
}

// SCRUM-247 (maquette SCRUM-247-1) : dossier d'une formation, ouvert depuis sa tuile de la Bibliothèque : seulement ses
// modèles de la formation, en cartes sans étiquette (RG4, RG18) ; lien « Rétablir le document type » seulement s'il
// en diffère (RG18 bis). Aucun bouton « Dupliquer » ici (RG14). RG7 : un clic sur un modèle l'ouvre dans l'éditeur.
// RG-M34 : un seul bouton « Créer un document » en haut à droite ; les éléments créés à partir de zéro (jamais de lien
// « Rétablir », RG-M31) ; étiquette « À signer » sur les documents qui ont une signature ; une formation sans élément
// propre s'ouvre avec un message (plus de retour à la Bibliothèque).
export function DossierFormation() {
  const { formation: id } = useParams()
  const toast = useToast()
  // SCRUM-240 (RG60) : le dossier regroupe documents, questionnaires et quiz propres à la formation
  const charger = useCallback(() => Promise.all([dossierFormation(id), formulairesDeLaFormation(id)]), [id])
  const { donnee, erreur } = useChargement(charger)
  const [aRetablir, setARetablir] = useState(null)
  const [copieARetablir, setCopieARetablir] = useState(null)
  // Modèles rétablis depuis l'ouverture du dossier (par type) : la carte reste, avec le contenu du document type
  const [retablis, setRetablis] = useState({})
  // SCRUM-240 : copies rétablies depuis l'ouverture du dossier (par identifiant)
  const [copiesRetablies, setCopiesRetablies] = useState({})
  const [creer, setCreer] = useState(false)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du dossier…" />
  const [{ formation, modeles: documents }, { formulaires: copies }] = donnee
  const modeles = documents.map((m) => retablis[m.id] || m)
  const formulaires = copies.map((f) => copiesRetablies[f.id] || f)
  const vide = modeles.length === 0 && formulaires.length === 0
  return (
    <div className="wrap modeles">
      {/* Demande de la BA : titre plus affiché (comme les rubriques), gardé pour les lecteurs d'écran */}
      <h1 className="sr-only">Bibliothèque</h1>
      <div className="frm-barre">
        <FilAriane retour={BIBLIOTHEQUE.lien} etapes={[BIBLIOTHEQUE, { libelle: formation.intitule }]} />
        <div className="frm-barre-actions">
          <button type="button" className="btn btn-primary" onClick={() => setCreer(true)}>
            <Icone nom="plus" taille={14} /> Créer un document
          </button>
        </div>
      </div>
      {vide && (
        <div className="mod-dossier-vide">
          <Icone nom="dossier" taille={28} />
          <b>Aucun document propre à cette formation</b>
          <span>Ce sont les documents types, questionnaires et quiz de la Bibliothèque qui s’appliquent. Créez un document ci-dessus pour en avoir un propre à cette formation.</span>
        </div>
      )}
      <div className="mod-grille">
        {modeles.map((m) => (
          <CarteDocument key={m.id} modele={m} etiquette={false}
            lien={m.origine === 'CREE' ? lienDocumentFormation(formation.id, m.id) : lienModeleFormation(formation.id, m.type)}>
            {m.signature && <span className="mod-statut-pastille mod-a-signer">À signer</span>}
            {m.origine !== 'CREE' && !m.identique_generique && (
              <div className="mod-modele-actions">
                <button type="button" className="mod-retablir" onClick={() => setARetablir(m)}>Rétablir le document type</button>
              </div>
            )}
          </CarteDocument>
        ))}
        {formulaires.map((f) => (
          <CarteDocument key={`formulaire-${f.id}`} modele={f} lien={lienCopieFormulaire(formation.id, f.id)} etiquette={false}
            miniature={<PageFormulaire contenu={f.contenu} nom={f.nom} variables={f.variables} />}>
            {f.different && (
              <div className="mod-modele-actions">
                <button type="button" className="mod-retablir" onClick={() => setCopieARetablir(f)}>
                  Rétablir le {f.type === 'QUIZ' ? 'quiz' : 'questionnaire'} de la Bibliothèque
                </button>
              </div>
            )}
          </CarteDocument>
        ))}
      </div>
      {copieARetablir && (
        <ConfirmerRetablirCopie formation={formation} copie={copieARetablir} onAnnuler={() => setCopieARetablir(null)}
          onRetabli={(retablie) => {
            setCopiesRetablies((r) => ({ ...r, [retablie.id]: retablie }))
            setCopieARetablir(null)
            toast(messageCopieRetablie(retablie.type, formation.intitule))
          }} />
      )}
      {aRetablir && (
        <ConfirmerRetablirGenerique formation={formation} modele={aRetablir} onAnnuler={() => setARetablir(null)}
          onRetabli={(retabli) => {
            setRetablis((r) => ({ ...r, [retabli.id]: retabli }))
            setARetablir(null)
            toast(messageGeneriqueRetabli(formation.intitule))
          }} />
      )}
      {creer && <FenetreCreerDocument formation={formation} onFermer={() => setCreer(false)} />}
    </div>
  )
}

// SCRUM-219 : un modèle de la formation dans l'éditeur (RG7), avec les variables du panneau
export function ModeleFormationOuvert() {
  const { formation: id, type } = useParams()
  const charger = useCallback(() => Promise.all([obtenirModeleFormation(id, type), listerVariables()]), [id, type])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du modèle…" />
  const [modele, catalogue] = donnee
  return <EditeurModeleGenerique key={`${modele.type}-${modele.formation.id}`} modele={modele} catalogue={catalogue} formation={modele.formation} />
}

// RG-M30 à RG-M33 : élément créé à partir de zéro depuis la fenêtre « Créer un document » : brouillon gardé dans le
// navigateur jusqu'à « Enregistrer » (nom et « Ce document doit être signé » venant de la fenêtre). Sans eux (page
// rechargée), retour au dossier de la formation : rien n'a été créé.
const CONTENU_VIDE = 'Écrivez votre texte ici. Utilisez les variables à droite pour les informations qui changent (nom de l’apprenant, dates…).'
const echapper = (texte) => texte.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function brouillonDocument(nom, signe, formation) {
  // RG-M32 : avec la case cochée, les zones de signature (par défaut : l'organisme) sont déjà en bas du document
  const signature = signe ? reglageInitial(null, null) : null
  const zones = signature ? `<div class="sigz" data-signataires="${signature.signataires.join(',')}" data-ordre="${signature.ordre}"></div>` : ''
  return { id: null, origine: 'CREE', type: null, nom, statut: 'FORMATION', formation, nom_fichier_importe: null, signature,
    identique_generique: null, variables: [], contenu: `<h1>${echapper(nom)}</h1><p>${CONTENU_VIDE}</p>${zones}` }
}

function useBrouillonFormation() {
  const { formation: id } = useParams()
  const { state } = useLocation()
  // SCRUM-267 : une copie de la feuille d'émargement part du modèle des Documents types
  const feuille = Boolean(state?.feuille)
  const charger = useCallback(() => Promise.all([listerVariables(), dossierFormation(id),
    feuille ? obtenirModele(FEUILLE_EMARGEMENT.toLowerCase()) : null]), [id, feuille])
  const { donnee, erreur } = useChargement(charger)
  return { id, state, donnee, erreur }
}

export function DocumentFormationNouveau() {
  const { id, state, donnee, erreur } = useBrouillonFormation()
  if (!state?.nom) return <Navigate to={lienDossier(id)} replace />
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement…" />
  const [catalogue, { formation }, feuille] = donnee
  const brouillon = feuille
    ? { ...brouillonDocument(state.nom, false, formation), type: FEUILLE_EMARGEMENT, contenu: feuille.contenu }
    : brouillonDocument(state.nom, state.signe, formation)
  return <EditeurModeleGenerique key={`cree-${formation.id}`} modele={brouillon} catalogue={catalogue} formation={formation} nouveau />
}

export function NouveauFormulaireFormation({ type }) {
  const { id, state, donnee, erreur } = useBrouillonFormation()
  if (!state?.nom) return <Navigate to={lienDossier(id)} replace />
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement…" />
  const [catalogue, { formation }] = donnee
  const formulaire = { ...nouveauFormulaire(type), nom: state.nom, formation }
  return <PageDuFormulaire key={`cree-${type}-${formation.id}`} formulaire={formulaire} catalogue={catalogue} />
}

// RG-M31 : document créé à partir de zéro, enregistré : l'éditeur, avec les variables du panneau
export function DocumentFormationOuvert() {
  const { formation: id, document } = useParams()
  const charger = useCallback(() => Promise.all([obtenirDocumentFormation(id, document), listerVariables()]), [id, document])
  const { donnee, erreur } = useChargement(charger)
  if (!donnee) return <PageEnChargement erreur={erreur} texte="Chargement du document…" />
  const [modele, catalogue] = donnee
  return <EditeurModeleGenerique key={`cree-${modele.id}`} modele={modele} catalogue={catalogue} formation={modele.formation} />
}
