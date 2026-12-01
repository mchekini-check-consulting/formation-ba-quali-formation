import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { DocumentModele } from '../modeles/DocumentModele'
import { PageFormulaire } from '../modeles/formulaires/PageFormulaire'
import { telechargerWord } from '../modeles/serviceApi'
import '../styles/modeles.css'
import { adresseWordElement, elementEnvoi } from './serviceApi'

// SCRUM-207 : fenêtre de lecture d'un document d'un envoi programmé, ouverte par un clic sur son nom dans la frise.
// Lecture seule, croix pour fermer. Document type : la version qui sera envoyée, sans personnalisation (variables en
// étiquettes) ; questionnaire : sa page en lecture seule. Document importé depuis Word : téléchargé en Word au lieu d'être
// affiché (décision BA), puis la fenêtre se ferme.
export function FenetreDocumentEnvoi({ sessionId, envoi, numero, onFermer }) {
  const [element, setElement] = useState(null)
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    let actif = true
    elementEnvoi(sessionId, envoi.id, numero)
      .then(async (e) => {
        if (!actif) return
        if (e.importe) {
          await telechargerWord(adresseWordElement(sessionId, envoi.id, numero), `Modèle - ${e.nom}.docx`)
          if (actif) onFermer()
        } else {
          setElement(e)
        }
      })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [sessionId, envoi.id, numero, onFermer])

  const nom = element?.nom || envoi.elements[numero - 1]?.nom || 'Document'
  let contenu
  if (erreur) contenu = <ErreurChargement erreur={erreur} />
  else if (!element) contenu = <p className="chargement">Chargement du document…</p>
  else if (element.type === 'QUESTIONNAIRE') contenu = <PageFormulaire contenu={element.contenu} nom={element.nom} variables={element.variables} />
  else contenu = <DocumentModele contenu={element.contenu} variables={element.variables} nom={element.nom} />

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre fd-fenetre" aria-modal="true" aria-labelledby="fd-titre">
        <header className="mod-fenetre-tete">
          <h2 id="fd-titre">{nom}</h2>
          <button type="button" className="pa-croix ns-croix" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        </header>
        <div className="mod-fenetre-doc doc-zone">{contenu}</div>
      </dialog>
    </Modal>
  )
}
