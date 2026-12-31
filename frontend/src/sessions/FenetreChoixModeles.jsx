import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { DocumentModele } from '../modeles/DocumentModele'
import { PageFormulaire } from '../modeles/formulaires/PageFormulaire'
import { RUBRIQUES, texteNombre } from '../modeles/bibliotheque'
import '../styles/modeles.css'
import { cleElement } from './regleEnvoi'

// SCRUM-171 : fenêtre « Choisir dans mes modèles », ouverte par-dessus le panneau « Ajouter un envoi » (étape 1).
// Éléments déjà dans l'étape 1 : cochés, grisés, « Déjà ajouté » (décision BA). « Ajouter à l’envoi » (désactivé sans
// case cochée) rend les éléments cochés à `onAjouter` ; « Annuler » et la croix ferment sans rien ajouter.
// SCRUM-202 : `unique` (fichier d'une ligne du plan type) : un seul élément peut être coché, bouton « Choisir ».
// SCRUM-297 (RG7) : `conseille` : le document type conseillé pour cette ligne du plan type, étiquette « Conseillé ».
// SCRUM-284 (maquettes 284_1 à 284_5) : même affichage que la Bibliothèque (rubriques, cartes avec miniature, navigation
// par dossier avec « ← Retour » et fil d'Ariane « Mes modèles › … », « Sélectionner » sur chaque carte), limité au `type`
// de l'onglet : DOCUMENT (documents types, documents de la formation de la session), QUESTIONNAIRE
// (rubrique Questionnaires) ou QUIZ (directement les quiz). Pied : « N modèles sélectionnés ».
// Retour de la BA : la tuile de la formation de la session (section « Formations ») apparaît dans les trois onglets dès
// qu'elle a des modèles du type de l'onglet : documents types adaptés pour elle, documents, questionnaires ou quiz créés
// pour elle. Onglet Quiz : accueil (rubrique Quiz + formation) seulement si la formation a ses propres quiz.
// Pas de documents importés ; « Formations » à côté des modèles communs, sur la même ligne (décisions BA).
const SOUS_TITRES = {
  DOCUMENT: 'Onglet Documents · documents uniquement',
  QUESTIONNAIRE: 'Onglet Questionnaires · questionnaires uniquement',
  QUIZ: 'Onglet Quiz · quiz uniquement',
}
const DU_TYPE = {
  DOCUMENT: (e) => e.type !== 'QUESTIONNAIRE',
  QUESTIONNAIRE: (e) => e.type === 'QUESTIONNAIRE' && !e.quiz,
  QUIZ: (e) => e.type === 'QUESTIONNAIRE' && Boolean(e.quiz),
}
const estDeFormation = (e) => Boolean(e.dossier)
// Dossiers de la fenêtre : titre du fil d'Ariane et éléments affichés (modèles communs : hors formation)
const DOSSIERS = {
  types: { titre: 'Documents types', retenu: (e) => e.type === 'DOCUMENT' && !estDeFormation(e) },
  formation: { titre: null, retenu: estDeFormation },
  questionnaires: { titre: 'Questionnaires', retenu: (e) => DU_TYPE.QUESTIONNAIRE(e) && !estDeFormation(e) },
  quiz: { titre: 'Quiz', retenu: (e) => DU_TYPE.QUIZ(e) && !estDeFormation(e) },
}
// Dossier des modèles communs de chaque onglet
const COMMUN = { DOCUMENT: 'types', QUESTIONNAIRE: 'questionnaires', QUIZ: 'quiz' }
const RUBRIQUE = Object.fromEntries(RUBRIQUES.map((r) => [r.type, r]))

const TitreIcone = ({ nom }) => <span className="bib-titre-ic" aria-hidden="true"><Icone nom={nom} taille={15} /></span>
const Ouvrir = ({ texte = 'Ouvrir' }) => <span className="bib-ouvrir" aria-hidden="true">{texte} <Icone nom="arrow" taille={15} /></span>

// Carte d'une rubrique des modèles communs, comme dans la Bibliothèque ; ouvre son dossier
function CarteRubrique({ rubrique: r, nombre, onOuvrir, libelle = r.libelle }) {
  return (
    <button type="button" className={`bib-rubrique bib-rubrique-${r.couleur} cm-rubrique`} onClick={onOuvrir}
            aria-label={`${libelle}, ${texteNombre(nombre, r.mot)}`}>
      <span className="bib-rubrique-haut" aria-hidden="true">
        <span className={`bib-rubrique-ic bib-ic-${r.couleur}`}><Icone nom={r.icone} taille={24} /></span>
        <span className="bib-rubrique-nombre"><strong>{nombre}</strong> <span>{r.mot[nombre === 1 ? 0 : 1]}</span></span>
      </span>
      <span className="bib-rubrique-bas" aria-hidden="true">
        <b>{r.libelle}</b>
        <span className="bib-rubrique-texte">{r.texte}</span>
        <span className="bib-exemples">{r.exemples.map((e) => <span key={e}>{e}</span>)}</span>
        <Ouvrir texte={r.voir} />
      </span>
    </button>
  )
}

// Miniature : page du document, du questionnaire ou du quiz
function Miniature({ element: e }) {
  let page = null
  if (e.contenu !== undefined && e.type === 'QUESTIONNAIRE') page = <PageFormulaire contenu={e.contenu} nom={e.nom} variables={e.variables} />
  else if (e.contenu !== undefined) page = <DocumentModele contenu={e.contenu} variables={e.variables} />
  return <div className="mod-mini"><span className="mod-mini-page" aria-hidden="true">{page}</span></div>
}

// Repère de couleur devant le nom, comme dans la Bibliothèque
function repere(e) {
  if (e.type === 'QUESTIONNAIRE') return e.quiz ? 'quiz' : 'questionnaire'
  return String(e.reference).startsWith('formation-') ? 'cree' : String(e.reference).toLowerCase()
}

const texteSelection = (etat) => ({ deja: 'Déjà ajouté', coche: 'Sélectionné' }[etat] || 'Sélectionner')

// Carte d'un modèle : miniature, nom, statut, puis la case « Sélectionner » / « Sélectionné » / « Déjà ajouté »
function CarteChoix({ element: e, etat, onBasculer, conseille }) {
  return (
    <article className={`mod-modele cm-carte${etat ? ` cm-carte-${etat}` : ''}`} aria-label={e.nom}>
      <Miniature element={e} />
      <div className="mod-modele-corps">
        <span className={`mod-modele-nom mod-type-${repere(e)}`}>{e.nom}</span>
        {e.statut && <span className="mod-statut-pastille">{e.statut}</span>}
        {conseille && <span className="mod-statut-pastille mod-conseille">Conseillé</span>}
        {/* Critère 13 (RG-S01) : seuls les documents qui ont une signature */}
        {e.aSigner && <span className="mod-statut-pastille mod-a-signer">À signer</span>}
        <label className="cm-selection">
          <input type="checkbox" checked={Boolean(etat)} disabled={etat === 'deja'} onChange={onBasculer}
                 aria-label={`${texteSelection(etat)} ${e.nom}`} />
          {texteSelection(etat)}
        </label>
      </div>
    </article>
  )
}

// Section de l'accueil : titre, sous-titre, puis sa carte
function Section({ id, icone, titre, sous, children }) {
  return (
    <section className="bib-communs cm-communs" aria-labelledby={id}>
      <div className="bib-section-titre"><h3 id={id}><TitreIcone nom={icone} />{titre}</h3><small>{sous}</small></div>
      <div className="bib-rubriques">{children}</div>
    </section>
  )
}

// Accueil (284_1, 284_4) : carte des modèles communs et, au même niveau à côté, carte de la formation de la session
// (même présentation qu'une rubrique, décision BA ; couleur différente de celle de la rubrique de l'onglet)
function Accueil({ type, elements, onOuvrir }) {
  const rubrique = RUBRIQUE[type]
  const communs = elements.filter(DOSSIERS[COMMUN[type]].retenu)
  const deFormation = elements.filter(estDeFormation)
  const intitule = deFormation[0]?.dossier || 'Formation de la session'
  const mots = type === 'DOCUMENT' ? ['document', 'documents'] : rubrique.mot
  const formation = {
    libelle: intitule, icone: 'diplome', mot: mots, couleur: rubrique.couleur === 'bleu' ? 'violet' : 'bleu',
    texte: `Les ${mots[1]} propres à la formation de cette session.`, exemples: [], voir: 'Ouvrir le dossier',
  }
  return (
    <div className="cm-accueil">
      <Section id="cm-communs" icone="dossier" titre="Modèles communs" sous="utilisés par toutes vos formations">
        <CarteRubrique rubrique={rubrique} nombre={communs.length} onOuvrir={() => onOuvrir(COMMUN[type])} />
      </Section>
      {deFormation.length > 0 && (
        <Section id="cm-formations" icone="diplome" titre="Formations" sous="propres à la formation de la session">
          <CarteRubrique rubrique={formation} nombre={deFormation.length} onOuvrir={() => onOuvrir('formation')}
                         libelle={`Ouvrir le dossier ${intitule}`} />
        </Section>
      )}
    </div>
  )
}

// Dossier ouvert : « ← Retour » (vers l'accueil ; sans accueil, `onAccueil` nul : ferme la fenêtre), fil d'Ariane
// « Mes modèles › … », puis ses cartes
function Dossier({ dossier, elements, etat, onBasculer, onAccueil, onFermer, conseille }) {
  const ouvert = DOSSIERS[dossier]
  const deFormation = dossier === 'formation'
  const titre = deFormation ? (elements.find(estDeFormation)?.dossier || 'Formation de la session') : ouvert.titre
  const affiches = elements.filter(ouvert.retenu)
  return (
    <>
      <div className="mod-fil cm-fil">
        <button type="button" className="btn btn-line btn-sm" onClick={onAccueil || onFermer}>← Retour</button>
        <nav aria-label="Fil d'Ariane">
          {onAccueil
            ? <button type="button" className="cm-lien" onClick={onAccueil}>Mes modèles</button>
            : <span>Mes modèles</span>}
          <span aria-hidden="true"> › </span>
          {deFormation && <><span>Formations</span><span aria-hidden="true"> › </span></>}
          <b aria-current="page">{titre}</b>
        </nav>
      </div>
      {affiches.length === 0
        ? <p className="cm-vide">Aucun modèle dans ce dossier.</p>
        : (
          <div className="mod-grille cm-grille">
            {affiches.map((e) => (
              <CarteChoix key={cleElement(e)} element={e} etat={etat(e)} onBasculer={() => onBasculer(e)}
                          conseille={Boolean(conseille) && !estDeFormation(e) && e.reference === conseille} />
            ))}
          </div>
        )}
    </>
  )
}

function texteSelectionnes(n) {
  if (n === 0) return 'Aucun modèle sélectionné'
  return <><b>{n}</b> {n > 1 ? 'modèles sélectionnés' : 'modèle sélectionné'}</>
}

function texteBouton(unique, n) {
  if (unique) return 'Choisir'
  return n ? `Ajouter à l’envoi (${n})` : 'Ajouter à l’envoi'
}

export function FenetreChoixModeles({ bibliotheque, choisis, onAjouter, onFermer, type = 'DOCUMENT', unique = false, sousTitre = null, conseille = null }) {
  const elements = bibliotheque.filter(DU_TYPE[type])
  // Onglet Quiz sans quiz propre à la formation : pas d'accueil, directement les quiz (maquette 284_5)
  const accueil = type !== 'QUIZ' || elements.some(estDeFormation)
  const [dossier, setDossier] = useState(accueil ? null : 'quiz') // null : accueil
  const [coches, setCoches] = useState([])
  const deja = new Set(choisis.map(cleElement))
  const cles = new Set(coches.map(cleElement))

  const basculer = (e) => setCoches((c) => {
    if (cles.has(cleElement(e))) return c.filter((x) => cleElement(x) !== cleElement(e))
    return unique ? [e] : [...c, e]
  })
  const etat = (e) => {
    if (deja.has(cleElement(e))) return 'deja'
    return cles.has(cleElement(e)) ? 'coche' : ''
  }
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog cm-fenetre" aria-modal="true" aria-labelledby="cm-titre">
        <div className="cm-tete">
          <div>
            <h2 id="cm-titre">Choisir dans mes modèles</h2>
            <p className="cm-sous-titre">{sousTitre || SOUS_TITRES[type]}</p>
          </div>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </div>
        <div className="cm-corps">
          {dossier
            ? <Dossier dossier={dossier} elements={elements} etat={etat} onBasculer={basculer} conseille={conseille}
                       onAccueil={accueil ? () => setDossier(null) : null} onFermer={onFermer} />
            : <Accueil type={type} elements={elements} onOuvrir={setDossier} />}
        </div>
        <div className="cm-pied">
          <span className="cm-compte" aria-live="polite">{texteSelectionnes(coches.length)}</span>
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={coches.length === 0} onClick={() => onAjouter(coches)}>
            {texteBouton(unique, coches.length)}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
