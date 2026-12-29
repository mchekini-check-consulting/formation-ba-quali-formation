import { useEffect, useRef, useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { etapesAttente, FORMATS_IA, MESSAGE_IA_INDISPONIBLE, proposerFormation, TEXTE_MIN } from './serviceIA'
import './formationIa.css'

const MODES = [
  ['document', '📄', 'À partir d’un document', 'Un ancien programme en PDF, Word ou PowerPoint.'],
  ['phrases', '✍️', 'À partir de quelques phrases', 'Titre, public, durée et ce que les stagiaires doivent savoir faire.'],
]
const PAUSE_ETAPE_MS = 1500

// Attente : une coche par étape passée, un petit cercle qui tourne sur l'étape en cours ; les étapes avancent pendant
// l'appel, la dernière se coche à la réponse
function Attente({ mode, etape }) {
  const etapes = etapesAttente(mode)
  return (
    <dialog open className="dialog ia-fenetre" aria-modal="true" aria-labelledby="ia-attente-titre">
      <h2 id="ia-attente-titre">✨ L’IA remplit votre formation</h2>
      <ol className="ia-etapes" aria-live="polite">
        {etapes.map((texte, i) => {
          const classe = i < etape ? 'faite' : (i === etape && 'en-cours') || ''
          return (
            <li key={texte} className={classe}>
              {i < etape && <Icone nom="check" taille={16} epaisseur={3} />}
              {i === etape && <span className="ia-tourne" aria-hidden="true"></span>}
              {i > etape && <span className="ia-rond" aria-hidden="true"></span>}
              <span>{texte}{i < etape ? ' : fait' : ''}{i === etape ? ' : en cours' : ''}</span>
            </li>
          )
        })}
      </ol>
    </dialog>
  )
}

// Zone de dépôt du document : un bouton (clavier), ou glisser-déposer ; le nom du fichier une fois choisi
function ZoneDocument({ fichier, erreur, onFichier }) {
  const choix = useRef(null)
  const [survol, setSurvol] = useState(false)
  const deposer = (e) => { e.preventDefault(); setSurvol(false); onFichier(e.dataTransfer.files?.[0]) }
  return (
    <div>
      <input ref={choix} type="file" accept={FORMATS_IA} hidden aria-hidden="true" tabIndex={-1} data-testid="ia-fichier"
             onChange={(e) => onFichier(e.target.files?.[0])} />
      <button type="button" className={`ia-depot ${erreur ? 'err' : ''} ${survol ? 'survol' : ''}`}
              aria-describedby={erreur ? 'ia-err-fichier' : undefined} onClick={() => choix.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setSurvol(true) }} onDragLeave={() => setSurvol(false)} onDrop={deposer}>
        {fichier ? <>📎 <span>{fichier.name}</span></> : <>⬆️ <span>Glissez votre fichier ici ou <u>choisissez un fichier</u></span></>}
      </button>
      {erreur && <p className="ia-err" id="ia-err-fichier" role="alert">{erreur}</p>}
    </div>
  )
}

// Zone « Décrivez votre formation » (mode « quelques phrases »)
function ZoneDescription({ texte, erreur, onTexte }) {
  return (
    <div className="field">
      <label className="lbl" htmlFor="ia-texte">Décrivez votre formation</label>
      <textarea className={`inp ${erreur ? 'err' : ''}`} id="ia-texte" rows={4} value={texte} onChange={(e) => onTexte(e.target.value)}
                placeholder="Ex. : Excel niveau intermédiaire, 14 h en présentiel, pour des salariés qui utilisent Excel tous les jours."
                aria-describedby={erreur ? 'ia-err-texte' : undefined} aria-invalid={erreur ? true : undefined} />
      {erreur && <p className="ia-err" id="ia-err-texte" role="alert">{erreur}</p>}
    </div>
  )
}

// SCRUM-308 : « ✨ Remplir la formation avec l'IA » : un document (PDF, Word, PowerPoint) ou quelques phrases ; la
// proposition est rendue à l'écran (onProposition), rien n'est enregistré. IA indisponible : onIndisponible(message).
export default function FenetreRemplirIA({ modeInitial = 'document', form, modaliteChoisie, onProposition, onIndisponible, onFermer }) {
  const [mode, setMode] = useState(modeInitial)
  const [fichier, setFichier] = useState(null)
  const [texte, setTexte] = useState('')
  const [erreurs, setErreurs] = useState({})
  const [etape, setEtape] = useState(null) // null : saisie ; sinon l'étape d'attente en cours
  const minuterie = useRef(null)
  useEffect(() => () => clearInterval(minuterie.current), [])

  const choisirFichier = (f) => { if (f) { setFichier(f); setErreurs({}) } }

  async function remplir() {
    const parDocument = mode === 'document'
    if (parDocument && !fichier) { setErreurs({ fichier: 'Ajoutez d’abord un document' }); return }
    if (!parDocument && texte.trim().length < TEXTE_MIN) {
      setErreurs({ texte: texte.trim() ? 'Décrivez un peu plus votre formation' : 'Ajoutez un document ou décrivez votre formation' })
      return
    }
    setErreurs({})
    setEtape(0)
    // Les étapes avancent pendant l'appel, sans jamais cocher la dernière avant la réponse
    minuterie.current = setInterval(() => setEtape((e) => Math.min(e + 1, etapesAttente(mode).length - 1)), PAUSE_ETAPE_MS)
    try {
      const proposition = await proposerFormation({ fichier: parDocument ? fichier : null, texte, form, modaliteChoisie })
      clearInterval(minuterie.current)
      setEtape(etapesAttente(mode).length)
      onProposition(proposition, { fichier: parDocument ? fichier : null, texte: parDocument ? '' : texte })
    } catch (e) {
      clearInterval(minuterie.current)
      setEtape(null)
      if (e.champs) setErreurs(e.champs)
      else onIndisponible(e.message || MESSAGE_IA_INDISPONIBLE)
    }
  }

  if (etape !== null) return <Modal onFermer={() => {}}><Attente mode={mode} etape={etape} /></Modal>
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog ia-fenetre" aria-modal="true" aria-labelledby="ia-fenetre-titre">
        <h2 id="ia-fenetre-titre">✨ Remplir la formation avec l’IA</h2>
        <div className="ia-choix" role="radiogroup" aria-label="Source">
          {MODES.map(([code, icone, titre, aide]) => (
            <button type="button" key={code} role="radio" aria-checked={mode === code} className={`ia-option ${mode === code ? 'on' : ''}`}
                    onClick={() => { setMode(code); setErreurs({}) }}>
              <span aria-hidden="true">{icone}</span><span><b>{titre}</b><small>{aide}</small></span>
            </button>
          ))}
        </div>
        {mode === 'document'
          ? <ZoneDocument fichier={fichier} erreur={erreurs.fichier} onFichier={choisirFichier} />
          : <ZoneDescription texte={texte} erreur={erreurs.texte} onTexte={setTexte} />}
        <p className="ia-aide">L’IA reprend aussi vos Paramètres (référent handicap…) et s’inspire de vos formations existantes. 🔒 Vos données ne servent pas à entraîner l’IA.</p>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onFermer}>Annuler</button>
          <button type="button" className="btn btn-ia" onClick={() => { void remplir() }}>✨ Remplir les blocs</button>
        </div>
      </dialog>
    </Modal>
  )
}
