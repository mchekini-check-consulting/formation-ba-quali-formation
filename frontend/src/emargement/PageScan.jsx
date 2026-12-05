import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { heureLisible } from './reglesEmargement'
import { scannerQr } from './serviceEmargement'
import './emargement.css'

// SCRUM-265 (RG-E07, RG-E08) : page ouverte en scannant le QR code, sur le téléphone de l'apprenant, sans compte.
// QR code valable : la demi-journée est reconnue (la signature de présence est le lot C, SCRUM-254) ; sinon le
// message du serveur (« Ce QR code a expiré. Scannez celui affiché à l'écran. », « La demi-journée est terminée. »…).
export function PageScan() {
  const { jeton } = useParams()
  const [demi, setDemi] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { scannerQr(jeton).then(setDemi).catch(setErreur) }, [jeton])
  return (
    <main className="em-public em-telephone">
      <h1>Émargement</h1>
      {!demi && !erreur && <p className="chargement">Vérification du QR code…</p>}
      {erreur && <p className="em-message em-message-ko" role="alert">{erreur.message}</p>}
      {demi && (
        <div className="em-message" role="status">
          <b>{demi.formation}</b>
          <span>{demi.date_libelle} · {demi.periode_libelle} · signature possible jusqu’à {heureLisible(demi.heure_fin)}</span>
          <span>QR code reconnu. La signature de présence depuis le téléphone arrive prochainement.</span>
        </div>
      )}
    </main>
  )
}
