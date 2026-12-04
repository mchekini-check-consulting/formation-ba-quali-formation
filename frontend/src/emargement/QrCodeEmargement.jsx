import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { adresseScan } from './reglesEmargement'

// SCRUM-252 (RG-E07) : QR code de la demi-journée, redemandé au serveur toutes les 5 secondes (un nouveau jeton
// signé à chaque fois, valable quelques secondes) ; « Nouveau code dans N s ». `charger` : () => Promise<{ jeton,
// renouveler_dans }>.
export function QrCodeEmargement({ charger }) {
  const [qr, setQr] = useState(null)
  const [reste, setReste] = useState(0)
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    let actif = true
    let minuteur
    async function suivant() {
      try {
        const { jeton, renouveler_dans: duree } = await charger()
        const image = await QRCode.toDataURL(adresseScan(jeton), { margin: 1, width: 320, errorCorrectionLevel: 'M' })
        if (!actif) return
        setQr(image)
        setErreur(null)
        setReste(duree)
        minuteur = setTimeout(suivant, duree * 1000)
      } catch (e) {
        if (actif) setErreur(e.message)
      }
    }
    void suivant()
    return () => { actif = false; clearTimeout(minuteur) }
  }, [charger])

  useEffect(() => {
    const compte = setInterval(() => setReste((r) => Math.max(r - 1, 0)), 1000)
    return () => clearInterval(compte)
  }, [])

  if (erreur) return <p className="mod-erreur" role="alert">{erreur}</p>
  if (!qr) return <p className="chargement">Préparation du QR code…</p>
  return (
    <figure className="em-qr">
      <img src={qr} alt="QR code à scanner pour signer sa présence" width={320} height={320} />
      <figcaption>Nouveau code dans {reste} s</figcaption>
    </figure>
  )
}
