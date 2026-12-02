import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icone from '../../components/Icone'
import { Modal } from '../../components/Modal'
import { LIEN_QUIZ } from '../bibliotheque'
import { importerFormulaire, telechargerModeleImport } from '../serviceApi'
import { ACCEPTE_FORMULAIRE, FICHIER_MANQUANT, messageImport, titreImporte, verifierFichierFormulaire } from './reglesImport'

// SCRUM-242 « Importer son propre questionnaire ou quiz (Word ou Excel) » (prototype « Bibliothèque », RG69 à RG72) :
// zone d'import du panneau de droite, bandeau après l'import, fenêtre « Importer un quiz » de la liste des quiz.

// Zone de dépôt : un clic ouvre le choix du fichier, on peut aussi y déposer un fichier (glisser-déposer)
export function ZoneImport({ libelle, className, envoi = false, onFichier, children }) {
  const champ = useRef(null)
  const [survol, setSurvol] = useState(false)

  function choisir(e) {
    const fichier = e.target.files?.[0]
    e.target.value = '' // le même fichier peut être choisi à nouveau
    if (fichier) onFichier(fichier)
  }

  function deposer(e) {
    e.preventDefault()
    setSurvol(false)
    const fichier = e.dataTransfer.files?.[0]
    if (fichier) onFichier(fichier)
  }

  return (
    <>
      <button type="button" className={`${className}${survol ? ' frm-depot-survol' : ''}`} disabled={envoi}
        onClick={() => champ.current.click()} onDrop={deposer} onDragLeave={() => setSurvol(false)}
        onDragOver={(e) => { e.preventDefault(); setSurvol(true) }}>
        {envoi ? 'Import en cours…' : children}
      </button>
      <input ref={champ} type="file" hidden aria-label={libelle} accept={ACCEPTE_FORMULAIRE} onChange={choisir} />
    </>
  )
}

// RG71 : « Télécharger le modèle Excel » (questionnaire ou quiz)
function LienModeleExcel({ type, onErreur }) {
  return (
    <button type="button" className="pm-lien frm-modele-excel"
      onClick={() => telechargerModeleImport(type).catch((e) => onErreur(e.message))}>
      Télécharger le modèle Excel
    </button>
  )
}

// RG69 : panneau de droite d'un formulaire ouvert : « Importer mon questionnaire / quiz (Word ou Excel) » et le modèle
// Excel ; après un import, le nom du fichier et « Remplacer le fichier »
export function PanneauImport({ quiz, fichierImporte, envoi, erreur, onFichier }) {
  const mot = quiz ? 'quiz' : 'questionnaire'
  const [erreurModele, setErreurModele] = useState(null)
  return (
    <div className="frm-import">
      {fichierImporte
        ? (
          <div className="mod-importe">
            <Icone nom="doc" taille={18} />
            <p><b>{quiz ? 'Quiz importé' : 'Questionnaire importé'}</b><span title={fichierImporte}>{fichierImporte}</span></p>
            <ZoneImport libelle="Remplacer le fichier" className="mod-word mod-word-petit" envoi={envoi} onFichier={onFichier}>
              Remplacer le fichier
            </ZoneImport>
          </div>
        )
        : (
          <>
            <ZoneImport libelle={`Importer mon ${mot} (Word ou Excel)`} className="mod-word frm-depot" envoi={envoi} onFichier={onFichier}>
              <Icone nom="up" taille={16} /> Importer mon {mot} (Word ou Excel)
            </ZoneImport>
            <LienModeleExcel type={quiz ? 'QUIZ' : 'QUESTIONNAIRE'} onErreur={setErreurModele} />
          </>
        )}
      {(erreur || erreurModele) && <p className="mod-erreur" role="alert">{erreur || erreurModele}</p>}
    </div>
  )
}

// RG72 : bandeau « « fichier » importé : N questions. Vérifiez les questions encadrées en orange. »
export function BandeauImport({ fichier, nombre, onFermer }) {
  return (
    <section className="mod-guide frm-bandeau-import" role="status">
      <p><b>{messageImport(fichier, nombre)}</b> <span>Vérifiez les questions encadrées en orange.</span></p>
      <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>J’ai compris</button>
    </section>
  )
}

// RG69 (quiz seulement) : fenêtre « Importer un quiz » de la liste : fichier, nom facultatif ; le quiz s'ouvre ensuite,
// pas encore enregistré (RG72 : rien n'est créé avant « Enregistrer »)
export function FenetreImporterQuiz({ onFermer }) {
  const navigate = useNavigate()
  const [fichier, setFichier] = useState(null)
  const [nom, setNom] = useState('')
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)

  function choisir(f) {
    setFichier(f)
    setErreur(null)
  }

  async function importer() {
    const probleme = fichier ? verifierFichierFormulaire(fichier) : FICHIER_MANQUANT
    setErreur(probleme)
    if (probleme) return
    setEnvoi(true)
    try {
      const resultat = await importerFormulaire('QUIZ', fichier)
      void navigate(`${LIEN_QUIZ}/nouveau`, { state: { importe: { ...resultat, titre: titreImporte(nom, resultat, fichier.name) } } })
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog frm-fenetre-import" aria-modal="true" aria-labelledby="frm-import-titre">
        <h2 id="frm-import-titre">Importer un quiz</h2>
        <div className="field">
          <ZoneImport libelle="Fichier du quiz" className={`frm-depot-fenetre${fichier ? ' frm-depot-choisi' : ''}`}
            onFichier={choisir}>
            <Icone nom="up" taille={22} />
            {fichier
              ? <span><b>{fichier.name}</b> · <u>changer</u></span>
              : <span>Déposez votre fichier ici ou <u>parcourez</u></span>}
            <small>Word (.docx) ou Excel (.xlsx), 10 Mo maximum</small>
          </ZoneImport>
          <p className="hint"><LienModeleExcel type="QUIZ" onErreur={setErreur} /></p>
        </div>
        <div className="field">
          <label htmlFor="frm-import-nom">Nom du quiz <span className="frm-facultatif">(facultatif)</span></label>
          <input id="frm-import-nom" maxLength={120} placeholder="Ex. : Quiz final Excel avancé" value={nom}
            onChange={(e) => setNom(e.target.value)} />
        </div>
        {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-primary" onClick={importer} disabled={envoi}>
            {envoi ? 'Lecture du fichier…' : 'Importer'}
          </button>
        </div>
      </dialog>
    </Modal>
  )
}
