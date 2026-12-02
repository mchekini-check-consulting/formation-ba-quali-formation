import { useEffect, useState } from 'react'
import { PageEnChargement } from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { obtenirFormulaire } from '../serviceApi'
import { PageFormulaire } from './PageFormulaire'

// SCRUM-240 (prototype viewOrigForm d'une copie, RG45, RG61) : « Voir le questionnaire de la Bibliothèque » depuis la
// copie propre à une formation : le questionnaire (ou quiz) de la Bibliothèque tel qu'il est maintenant, en lecture
// seule, « Fermer ». Si la copie en est différente, `onRetablir` ajoute « Rétablir le questionnaire de la
// Bibliothèque », qui demande confirmation dans la page.
export function FenetreBibliothequeFormulaire({ formulaire, onFermer, onRetablir = null }) {
  const [bibliotheque, setBibliotheque] = useState(null)
  const [erreur, setErreur] = useState(null)
  const terme = formulaire.type === 'QUIZ' ? 'quiz de la Bibliothèque' : 'questionnaire de la Bibliothèque'

  useEffect(() => {
    let actif = true
    obtenirFormulaire(formulaire.bibliotheque_id).then((f) => { if (actif) setBibliotheque(f) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [formulaire.bibliotheque_id])

  const titre = `${terme.charAt(0).toUpperCase()}${terme.slice(1)} · ${formulaire.nom}`
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre" aria-modal="true" aria-labelledby="frm-bibliotheque-titre">
        <header className="mod-fenetre-tete">
          <h2 id="frm-bibliotheque-titre">{titre}</h2>
          <div className="frm-fenetre-actions">
            {onRetablir && <button type="button" className="btn btn-primary btn-sm" onClick={onRetablir}>Rétablir le {terme}</button>}
            <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
          </div>
        </header>
        <div className="mod-fenetre-doc">
          {bibliotheque
            ? <PageFormulaire contenu={bibliotheque.contenu} nom={bibliotheque.nom} variables={bibliotheque.variables} libelle={titre} />
            : <PageEnChargement erreur={erreur} texte="Chargement…" />}
        </div>
      </dialog>
    </Modal>
  )
}
