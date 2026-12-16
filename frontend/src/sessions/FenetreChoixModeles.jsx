import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { ART_COL, themeDe } from '../formations/themes'
import { DocumentModele } from '../modeles/DocumentModele'
import { PageFormulaire } from '../modeles/formulaires/PageFormulaire'
import { initiales, RUBRIQUES, texteNombre } from '../modeles/bibliotheque'
import '../styles/modeles.css'
import { cleElement } from './regleEnvoi'
import { dateFr } from './serviceApi'

// SCRUM-171 : fenêtre « Choisir dans mes modèles », ouverte par-dessus le panneau « Ajouter un envoi » (étape 1).
// Éléments déjà dans l'étape 1 : cochés, grisés, « Déjà ajouté » (décision BA). « Ajouter à l’envoi » (désactivé sans
// case cochée) rend les éléments cochés à `onAjouter` ; « Annuler » et la croix ferment sans rien ajouter.
// SCRUM-202 : `unique` (fichier d'une ligne du plan type) : un seul élément peut être coché, bouton « Choisir ».
// SCRUM-284 (maquettes 284_1 à 284_5) : même affichage que la Bibliothèque (rubriques, cartes avec miniature, navigation
// par dossier avec « ← Retour » et fil d'Ariane « Mes modèles › … », « Sélectionner » sur chaque carte), limité au `type`
// de l'onglet : DOCUMENT (documents types, documents de la formation de la session, documents importés), QUESTIONNAIRE
// (rubrique Questionnaires) ou QUIZ (directement les quiz). Pied : « N modèles sélectionnés ».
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
const estDeFormation = (e) => e.type === 'DOCUMENT' && String(e.reference).startsWith('formation-')
// Dossiers de la fenêtre : titre du fil d'Ariane et éléments affichés
const DOSSIERS = {
  types: { titre: 'Documents types', retenu: (e) => e.type === 'DOCUMENT' && !estDeFormation(e) },
  formation: { titre: null, retenu: estDeFormation },
  importes: { titre: 'Documents importés', retenu: (e) => Boolean(e.importe) },
  questionnaires: { titre: 'Questionnaires', retenu: DU_TYPE.QUESTIONNAIRE },
  quiz: { titre: 'Quiz', retenu: DU_TYPE.QUIZ },
}
const RUBRIQUE = Object.fromEntries(RUBRIQUES.map((r) => [r.type, r]))

const TitreIcone = ({ nom }) => <span className="bib-titre-ic" aria-hidden="true"><Icone nom={nom} taille={15} /></span>
const Ouvrir = ({ texte = 'Ouvrir' }) => <span className="bib-ouvrir" aria-hidden="true">{texte} <Icone nom="arrow" taille={15} /></span>

// Carte d'une rubrique des modèles communs, comme dans la Bibliothèque ; ouvre son dossier
function CarteRubrique({ rubrique: r, nombre, onOuvrir }) {
  return (
    <button type="button" className={`bib-rubrique bib-rubrique-${r.couleur} cm-rubrique`} onClick={onOuvrir}
            aria-label={`${r.libelle}, ${texteNombre(nombre, r.mot)}`}>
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

// Tuile (formation de la session ou document importé), comme les tuiles des formations de la Bibliothèque
function Tuile({ nom, sous, libelle, icone, couleurs, onOuvrir }) {
  const [debut, fin] = couleurs || []
  return (
    <button type="button" className="bib-tuile bib-tuile-formation cm-tuile" onClick={onOuvrir} aria-label={libelle}
            style={couleurs ? { '--t1': debut, '--t2': fin } : undefined}>
      {couleurs
        ? <span className="bib-tuile-initiales" style={{ backgroundImage: `linear-gradient(135deg, ${debut}, ${fin})`, color: '#fff' }} aria-hidden="true">{initiales(nom)}</span>
        : <span className="bib-tuile-initiales cm-tuile-ic" aria-hidden="true"><Icone nom={icone} taille={16} /></span>}
      <span className="bib-tuile-bas" aria-hidden="true">
        <span className="bib-tuile-nom" title={nom}>{nom}</span>
        <span className="bib-ligne"><span className="bib-tuile-sous">{sous}</span><Ouvrir /></span>
      </span>
    </button>
  )
}

// Section « Formations » ou « Documents importés » de l'accueil des documents
function Cadre({ id, icone, titre, texte, nombre, children }) {
  return (
    <section className="bib-cadre cm-cadre" aria-labelledby={id}>
      <div className="bib-cadre-tete">
        <div>
          <h3 id={id}><TitreIcone nom={icone} />{titre} <span className="bib-compte">{nombre}</span></h3>
          <p>{texte}</p>
        </div>
      </div>
      <div className="bib-tuiles">{children}</div>
    </section>
  )
}

// Miniature : page du document, du questionnaire ou du quiz ; document importé : « PDF IMPORTÉ »
function Miniature({ element: e }) {
  if (e.type === 'FICHIER') {
    return (
      <div className="mod-mini cm-mini-importe" aria-hidden="true">
        <Icone nom="up" taille={26} /><span>{`${(e.format || 'fichier').toUpperCase()} importé`}</span>
      </div>
    )
  }
  let page = null
  if (e.contenu !== undefined && e.type === 'QUESTIONNAIRE') page = <PageFormulaire contenu={e.contenu} nom={e.nom} variables={e.variables} />
  else if (e.contenu !== undefined) page = <DocumentModele contenu={e.contenu} variables={e.variables} />
  return <div className="mod-mini"><span className="mod-mini-page" aria-hidden="true">{page}</span></div>
}

// Repère de couleur devant le nom, comme dans la Bibliothèque
function repere(e) {
  if (e.type === 'QUESTIONNAIRE') return e.quiz ? 'quiz' : 'questionnaire'
  if (e.type === 'FICHIER') return 'fichier'
  return estDeFormation(e) ? 'cree' : String(e.reference).toLowerCase()
}

const texteSelection = (etat) => ({ deja: 'Déjà ajouté', coche: 'Sélectionné' }[etat] || 'Sélectionner')

// Carte d'un modèle : miniature, nom, statut, puis la case « Sélectionner » / « Sélectionné » / « Déjà ajouté »
function CarteChoix({ element: e, etat, onBasculer }) {
  return (
    <article className={`mod-modele cm-carte${etat ? ` cm-carte-${etat}` : ''}`} aria-label={e.nom}>
      <Miniature element={e} />
      <div className="mod-modele-corps">
        <span className={`mod-modele-nom mod-type-${repere(e)}`}>{e.nom}</span>
        {e.statut && <span className="mod-statut-pastille">{e.statut}</span>}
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

// Accueil des documents (284_1) ou des questionnaires (284_4) : modèles communs, puis formation et documents importés
function Accueil({ type, elements, onOuvrir }) {
  const rubrique = RUBRIQUE[type]
  const communs = elements.filter(type === 'DOCUMENT' ? DOSSIERS.types.retenu : DOSSIERS.questionnaires.retenu)
  const deFormation = elements.filter(estDeFormation)
  const importes = elements.filter(DOSSIERS.importes.retenu)
  const intitule = deFormation[0]?.dossier || 'Formation de la session'
  return (
    <>
      <section className="bib-communs cm-communs" aria-labelledby="cm-communs">
        <div className="bib-section-titre"><h3 id="cm-communs"><TitreIcone nom="dossier" />Modèles communs</h3><small>utilisés par toutes vos formations</small></div>
        <div className="bib-rubriques">
          <CarteRubrique rubrique={rubrique} nombre={communs.length} onOuvrir={() => onOuvrir(type === 'DOCUMENT' ? 'types' : 'questionnaires')} />
        </div>
      </section>
      {(deFormation.length > 0 || importes.length > 0) && (
        <div className="cm-cadres">
          {deFormation.length > 0 && (
            <Cadre id="cm-formations" icone="diplome" titre="Formations" texte="Les documents propres à chaque formation." nombre={1}>
              <Tuile nom={intitule} sous={texteNombre(deFormation.length, ['document', 'documents'])}
                     couleurs={ART_COL[themeDe(intitule)]} onOuvrir={() => onOuvrir('formation')}
                     libelle={`Ouvrir le dossier ${intitule}, ${texteNombre(deFormation.length, ['document', 'documents'])}`} />
            </Cadre>
          )}
          {importes.length > 0 && (
            <Cadre id="cm-importes" icone="up" titre="Documents importés" texte="Les documents chargés dans l’application." nombre={importes.length}>
              {importes.map((f) => (
                <Tuile key={cleElement(f)} nom={f.nom} icone="up" sous={f.date ? `Importé le ${dateFr(f.date)}` : 'Importé'}
                       libelle={`Ouvrir les documents importés : ${f.nom}`} onOuvrir={() => onOuvrir('importes')} />
              ))}
            </Cadre>
          )}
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

export function FenetreChoixModeles({ bibliotheque, choisis, onAjouter, onFermer, type = 'DOCUMENT', unique = false, sousTitre = null }) {
  const elements = bibliotheque.filter(DU_TYPE[type])
  const [dossier, setDossier] = useState(type === 'QUIZ' ? 'quiz' : null) // null : accueil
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
  const ouvert = dossier ? DOSSIERS[dossier] : null
  const titre = dossier === 'formation' ? (elements.find(estDeFormation)?.dossier || 'Formation de la session') : ouvert?.titre
  const affiches = ouvert ? elements.filter(ouvert.retenu) : []
  // « ← Retour » : vers l'accueil ; onglet Quiz (pas d'accueil) : ferme la fenêtre
  const retour = type === 'QUIZ' ? onFermer : () => setDossier(null)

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
          {ouvert ? (
            <>
              <div className="mod-fil cm-fil">
                <button type="button" className="btn btn-line btn-sm" onClick={retour}>← Retour</button>
                <nav aria-label="Fil d'Ariane">
                  {type === 'QUIZ'
                    ? <span>Mes modèles</span>
                    : <button type="button" className="cm-lien" onClick={() => setDossier(null)}>Mes modèles</button>}
                  <span aria-hidden="true"> › </span>
                  {dossier === 'formation' && <><span>Formations</span><span aria-hidden="true"> › </span></>}
                  <b aria-current="page">{titre}</b>
                </nav>
              </div>
              {affiches.length === 0
                ? <p className="cm-vide">Aucun modèle dans ce dossier.</p>
                : (
                  <div className="mod-grille cm-grille">
                    {affiches.map((e) => (
                      <CarteChoix key={cleElement(e)} element={e} etat={etat(e)} onBasculer={() => basculer(e)} />
                    ))}
                  </div>
                )}
            </>
          ) : <Accueil type={type} elements={elements} onOuvrir={setDossier} />}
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
