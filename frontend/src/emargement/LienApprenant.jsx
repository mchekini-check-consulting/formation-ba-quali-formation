import { useState } from 'react'

// SCRUM-269 (RG-E13, maquette prototype-sessions › « Envoyer le lien ») : sur la ligne d'un apprenant d'une feuille en
// cours qui n'a pas signé : « Envoyer le lien » (puis « Renvoyer le lien », « lien envoyé ») ; sans e-mail sur sa
// fiche : « Pas d'adresse e-mail ». `onEnvoyer()` envoie le lien (le message de confirmation s'affiche ailleurs).
export function LienApprenant({ apprenant, feuille, onEnvoyer }) {
  const [envoi, setEnvoi] = useState(false)
  if (!onEnvoyer || feuille.statut !== 'EN_COURS' || apprenant.signature) return null
  if (apprenant.sans_email) return <span className="em-lien-ligne em-sans-email">Pas d’adresse e-mail</span>
  async function envoyer() {
    setEnvoi(true)
    try {
      await onEnvoyer()
    } finally {
      setEnvoi(false)
    }
  }
  return (
    <span className="em-lien-ligne">
      {apprenant.lien_envoye && <span className="em-aide">lien envoyé</span>}
      <button type="button" className="btn btn-line btn-sm" disabled={envoi} onClick={envoyer}
        aria-label={`${apprenant.lien_envoye ? 'Renvoyer' : 'Envoyer'} le lien à ${apprenant.nom}`}>
        {envoi ? 'Envoi…' : apprenant.lien_envoye ? 'Renvoyer le lien' : 'Envoyer le lien'}
      </button>
    </span>
  )
}
