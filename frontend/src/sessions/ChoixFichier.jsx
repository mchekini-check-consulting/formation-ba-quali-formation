import { useEffect, useRef, useState } from 'react'
import { Modal } from '../components/Modal'
import Icone from '../components/Icone'
import { FenetreChoixModeles } from './FenetreChoixModeles'
import { normaliser } from './regles'
import { chargerBibliotheque, importerUnFichier } from './fichierEnvoi'
import { ACCEPT_IMPORT } from './regleEnvoi'
import { boutonAttente } from './reglePlanType'

// SCRUM-202 : choisir le fichier d'un envoi du plan type (fenêtre « Quels envois voulez-vous garder ? » et carte de la
// frise d'un envoi « Document à ajouter »). Document : menu « Choisir dans mes modèles » / « Importer un fichier » (ou
// glisser-déposer un fichier sur la ligne) ; questionnaire : fenêtre « Choisir un questionnaire » (questionnaires de la
// Bibliothèque : ceux du centre et ceux d'origine).

// Fenêtre « Choisir un questionnaire » (maquette 202_3) : recherche, « Mes questionnaires » puis « Questionnaires
// d'origine », un seul choix
// SCRUM-284 : `quiz` (Test de positionnement, Évaluation des acquis) : mêmes fenêtre et règles, avec les quiz
const MOTS_CHOIX = {
  questionnaire: { mot: 'questionnaire', mes: 'Mes questionnaires', origine: 'Questionnaires d’origine', detail: 'Questionnaire d’origine', liste: 'Questionnaires' },
  quiz: { mot: 'quiz', mes: 'Mes quiz', origine: 'Quiz d’origine', detail: 'Quiz d’origine', liste: 'Quiz' },
}
export function FenetreChoixQuestionnaire({ nomEnvoi, questionnaires, onChoisir, onAnnuler, quiz = false }) {
  const mots = quiz ? MOTS_CHOIX.quiz : MOTS_CHOIX.questionnaire
  const [recherche, setRecherche] = useState('')
  const [choisi, setChoisi] = useState(null)
  const r = normaliser(recherche.trim())
  const retenus = questionnaires.filter((q) => !r || normaliser(q.nom).includes(r))
  // SCRUM-284 : d'abord ceux de la formation de la session (copies ou créés pour elle)
  const deFormation = retenus.filter((q) => q.dossier)
  const groupes = [
    { titre: `Formation « ${deFormation[0]?.dossier} »`, liste: deFormation },
    { titre: mots.mes, liste: retenus.filter((q) => !q.fourni && !q.dossier), detail: 'Créé par votre centre' },
    { titre: mots.origine, liste: retenus.filter((q) => q.fourni), detail: mots.detail },
  ].filter((g) => g.liste.length > 0)
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog pt-questionnaires" aria-modal="true" aria-labelledby="pt-q-titre">
        <h2 id="pt-q-titre">Choisir un {mots.mot}</h2>
        <p className="pt-q-sous-titre">Pour l’envoi « {nomEnvoi} » · {mots.liste.toLowerCase()} de la Bibliothèque</p>
        <input type="search" className="inp" placeholder={`Rechercher un ${mots.mot}…`} aria-label={`Rechercher un ${mots.mot}`}
               autoComplete="off" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        <div className="pt-q-liste" role="radiogroup" aria-label={mots.liste}>
          {groupes.length === 0 && <p className="cm-vide">Aucun {mots.mot} ne correspond.</p>}
          {groupes.map((g) => (
            <section key={g.titre} aria-label={g.titre}>
              <h3>{g.titre}</h3>
              {g.liste.map((q) => (
                <label key={q.reference} className={`pt-q-choix${choisi?.reference === q.reference ? ' actif' : ''}`}>
                  <input type="radio" name="pt-questionnaire" checked={choisi?.reference === q.reference} onChange={() => setChoisi(q)} />
                  <span><b>{q.nom}</b><span>{g.detail || q.statut}</span></span>
                </label>
              ))}
            </section>
          ))}
        </div>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={!choisi} onClick={() => onChoisir(choisi)}>Choisir ce {mots.mot}</button>
        </div>
      </dialog>
    </Modal>
  )
}

// SCRUM-297 (RG7) : document type conseillé pour une ligne du plan type (code de la ligne -> type du document)
const CONSEILLES = { REGLEMENT: 'REGLEMENT' }

// Bouton « + Ajouter le document » (menu) ou « + Choisir un questionnaire » ; `onChoisi(element)` ; `onErreur(message)`
// (fichier refusé, Bibliothèque illisible). `bibliotheque` : éléments déjà chargés, sinon chargés à la première ouverture.
// `codePlan` : code de la ligne du plan type (étiquette « Conseillé » dans « Choisir dans mes modèles »).
export function BoutonFichier({ session, attente, nomEnvoi, codePlan = null, bibliotheque: fournie = null, onChoisi, onErreur, classe = '' }) {
  const [menu, setMenu] = useState(false)
  const [fenetre, setFenetre] = useState(null) // 'modeles' ou 'questionnaires'
  const [bibliotheque, setBibliotheque] = useState(fournie)
  const [enCours, setEnCours] = useState(false)
  const selecteur = useRef(null)
  const zone = useRef(null)
  const questionnaire = attente === 'QUESTIONNAIRE' || attente === 'QUIZ'
  const quiz = attente === 'QUIZ'

  useEffect(() => {
    if (!menu) return undefined
    const fermer = (e) => { if (!zone.current?.contains(e.target)) setMenu(false) }
    const echap = (e) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', fermer)
    document.addEventListener('keydown', echap)
    return () => { document.removeEventListener('mousedown', fermer); document.removeEventListener('keydown', echap) }
  }, [menu])

  async function ouvrir(quoi) {
    setMenu(false)
    let liste = fournie || bibliotheque
    if (!liste) {
      try {
        liste = await chargerBibliotheque(session)
        setBibliotheque(liste)
      } catch (e) {
        onErreur?.(e.message)
        return
      }
    }
    setFenetre(quoi)
  }
  function choisirModele(element) {
    setFenetre(null)
    onChoisi(element)
  }
  async function importer(fichier) {
    if (!fichier) return
    setEnCours(true)
    try {
      onChoisi(await importerUnFichier(session, fichier))
    } catch (e) {
      onErreur?.(e.message)
    }
    setEnCours(false)
  }
  const liste = fournie || bibliotheque || []
  return (
    <span className={`pt-zone ${classe}`} ref={zone}>
      <button type="button" className={`pt-ajouter${questionnaire ? ' pt-ajouter-q' : ''}`} disabled={enCours}
              aria-haspopup={questionnaire ? 'dialog' : 'menu'} aria-expanded={questionnaire ? undefined : menu}
              aria-label={`${boutonAttente(attente).slice(2)} : ${nomEnvoi}`}
              onClick={() => (questionnaire ? ouvrir('questionnaires') : setMenu(!menu))}>
        {enCours ? 'Import…' : boutonAttente(attente)}
      </button>
      {menu && (
        <span className="pt-menu" role="menu" aria-label={`Ajouter le document : ${nomEnvoi}`}>
          <button type="button" role="menuitem" onClick={() => ouvrir('modeles')}>Choisir dans mes modèles</button>
          <button type="button" role="menuitem" onClick={() => { setMenu(false); selecteur.current?.click() }}>Importer un fichier</button>
          <span className="pt-menu-aide">ou glissez-déposez un fichier sur la ligne</span>
        </span>
      )}
      <input ref={selecteur} type="file" accept={ACCEPT_IMPORT} hidden aria-label={`Importer un fichier : ${nomEnvoi}`}
             onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; void importer(f) }} />
      {fenetre === 'modeles' && (
        <FenetreChoixModeles bibliotheque={liste} choisis={[]} type="DOCUMENT" unique sousTitre={`Pour l’envoi « ${nomEnvoi} » · un seul document`}
                             conseille={CONSEILLES[codePlan] || null}
                             onAjouter={([e]) => choisirModele(e)} onFermer={() => setFenetre(null)} />
      )}
      {fenetre === 'questionnaires' && (
        <FenetreChoixQuestionnaire nomEnvoi={nomEnvoi} quiz={quiz} questionnaires={liste.filter((e) => e.type === 'QUESTIONNAIRE' && Boolean(e.quiz) === quiz)}
                                   onChoisir={(q) => { setFenetre(null); onChoisi(q) }} onAnnuler={() => setFenetre(null)} />
      )}
    </span>
  )
}

// Fichier choisi : nom, détail (« Modèle », « Fichier importé », « Questionnaire d'origine ») et croix pour le retirer
export function FichierChoisi({ element, onRetirer }) {
  const detail = { FICHIER: 'Fichier importé', DOCUMENT: 'Modèle de la Bibliothèque' }[element.type]
    || `${element.quiz ? 'Quiz' : 'Questionnaire'} ${element.fourni ? 'd’origine' : 'du centre'}`
  return (
    <span className="pt-fichier">
      <Icone nom="doc" taille={16} />
      <span className="pt-fichier-nom"><b title={element.nom}>{element.nom}</b><span>{detail}</span></span>
      <button type="button" className="pt-retirer" aria-label={`Retirer ${element.nom}`} onClick={onRetirer}><Icone nom="x" taille={14} /></button>
    </span>
  )
}
