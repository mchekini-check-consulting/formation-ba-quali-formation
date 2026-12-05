import { useState } from 'react'

// SCRUM-271 (RG-E19, maquette prototype-sessions › « Clôturer ») : un clic, sans nouvelle signature ; avant l'heure de
// fin, le serveur demande la confirmation (« La demi-journée n'est pas finie… Clôturer quand même ? »).
// `onCloturer(confirme)` appelle le serveur et lève l'erreur CONFIRMATION_REQUISE quand il faut confirmer.
export function BoutonCloturer({ feuille, onCloturer }) {
  const [confirmation, setConfirmation] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  if (!onCloturer || feuille.statut !== 'EN_COURS') return null
  async function cloturer(confirme) {
    setEnvoi(true)
    setErreur(null)
    try {
      await onCloturer(confirme)
      setConfirmation(null)
    } catch (e) {
      if (e.code === 'CONFIRMATION_REQUISE') setConfirmation(e.message)
      else setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }
  if (confirmation) {
    return (
      <div className="em-cloture-confirmer" role="alert">
        <p>{confirmation}</p>
        <span className="em-cloture-boutons">
          <button type="button" className="btn btn-line btn-sm" onClick={() => setConfirmation(null)}>Annuler</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={envoi} onClick={() => cloturer(true)}>
            Clôturer quand même
          </button>
        </span>
      </div>
    )
  }
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" disabled={envoi} onClick={() => cloturer(false)}>
        {envoi ? 'Clôture…' : 'Clôturer la demi-journée'}
      </button>
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
    </>
  )
}

// SCRUM-271 (RG-E21) : feuille non émargée : seul un commentaire du gestionnaire est possible (vide : retiré)
export function CommentaireFeuille({ feuille, onEnregistrer }) {
  const [texte, setTexte] = useState(feuille.commentaire || '')
  const [envoi, setEnvoi] = useState(false)
  if (!feuille.commentable && !feuille.commentaire) return null
  const date = feuille.commentaire_le && new Date(feuille.commentaire_le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
  async function enregistrer(e) {
    e.preventDefault()
    setEnvoi(true)
    try {
      await onEnregistrer(texte)
    } finally {
      setEnvoi(false)
    }
  }
  return (
    <section className="em-commentaire" aria-labelledby="em-commentaire-titre">
      <h3 id="em-commentaire-titre">Commentaire</h3>
      <p className="em-aide">Demi-journée non émargée : on ne peut plus signer. Expliquez ce qui s’est passé.</p>
      {feuille.commentaire && <p className="em-aide">Par {feuille.commentaire_par}{date && ` · ${date}`}</p>}
      {onEnregistrer && feuille.commentable
        ? (
          <form onSubmit={enregistrer} className="em-commentaire-form">
            <label htmlFor="em-commentaire-texte" className="sr-only">Votre commentaire</label>
            <textarea id="em-commentaire-texte" rows={3} maxLength={1000} value={texte} onChange={(e) => setTexte(e.target.value)} />
            <button type="submit" className="btn btn-primary btn-sm" disabled={envoi}>Enregistrer le commentaire</button>
          </form>
        )
        : <p>{feuille.commentaire}</p>}
    </section>
  )
}
