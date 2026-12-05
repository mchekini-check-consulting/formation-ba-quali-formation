import { useEffect, useState } from 'react'
import { Modal } from '../components/Modal'
import { dateCourte } from './reglesEmargement'
import { fichierFeuille } from './serviceEmargement'

// SCRUM-271 (2/2, RG-E23 à RG-E25, maquette prototype-sessions : « Feuille PDF », « Preuves ») : sur une feuille
// clôturée de l'onglet Émargement : « Voir la feuille » (le PDF figé à la clôture, dans une fenêtre) et « Preuves »
// (fichier téléchargé, gestionnaire seulement).
function FenetrePdf({ sessionId, feuille, onFermer }) {
  const [adresse, setAdresse] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => {
    let url = null
    let actif = true
    fichierFeuille(sessionId, feuille.id, 'pdf').then((blob) => {
      url = URL.createObjectURL(blob)
      if (actif) setAdresse(url)
    }).catch((e) => actif && setErreur(e.message))
    return () => {
      actif = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [sessionId, feuille.id])
  const titre = `Feuille d’émargement · ${dateCourte(feuille.date)} ${feuille.periode_libelle}`
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre em-fenetre-pdf" aria-modal="true" aria-label={titre}>
        <div className="em-fenetre-pdf-tete">
          <h2>{titre}</h2>
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
        </div>
        {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
        {!erreur && !adresse && <p className="chargement">Chargement de la feuille…</p>}
        {adresse && <iframe className="em-pdf" title={titre} src={adresse} />}
      </dialog>
    </Modal>
  )
}

async function telecharger(sessionId, feuille) {
  const blob = await fichierFeuille(sessionId, feuille.id, 'preuves')
  const adresse = URL.createObjectURL(blob)
  const lien = document.createElement('a')
  lien.href = adresse
  lien.download = `Preuves de signature - ${dateCourte(feuille.date)} ${feuille.periode_libelle}.pdf`
  document.body.append(lien)
  lien.click()
  lien.remove()
  setTimeout(() => URL.revokeObjectURL(adresse), 1000)
}

export function FichiersFeuille({ sessionId, feuille }) {
  const [pdf, setPdf] = useState(false)
  const [erreur, setErreur] = useState(null)
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setPdf(true)}>Voir la feuille</button>
      <button type="button" className="btn btn-line btn-sm"
        onClick={() => { setErreur(null); telecharger(sessionId, feuille).catch((e) => setErreur(e.message)) }}>
        Preuves
      </button>
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      {pdf && <FenetrePdf sessionId={sessionId} feuille={feuille} onFermer={() => setPdf(false)} />}
    </>
  )
}
