import { useEffect, useState } from 'react'
import { PageEnChargement } from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { obtenirOrigineFormulaire } from '../serviceApi'
import { PageFormulaire } from './PageFormulaire'

// SCRUM-236 (maquette SCRUM-236-3, prototype viewOrigForm, RG45) : « Voir le modèle d'origine » d'un questionnaire
// fourni : la version fournie en lecture seule, « Fermer ». Si le questionnaire a été modifié ou importé, elle propose
// aussi « Rétablir le modèle d'origine » (confirmation et action : SCRUM-241, inactif jusque-là).
export function FenetreOrigineFormulaire({ formulaire, onFermer }) {
  const [origine, setOrigine] = useState(null)
  const [erreur, setErreur] = useState(null)
  const modifie = ['PERSONNALISE', 'IMPORTE'].includes(formulaire.statut)

  useEffect(() => {
    let actif = true
    obtenirOrigineFormulaire(formulaire.id).then((o) => { if (actif) setOrigine(o) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [formulaire.id])

  const titre = `Modèle d’origine · ${formulaire.nom}`
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre" aria-modal="true" aria-labelledby="frm-origine-titre">
        <header className="mod-fenetre-tete">
          <h2 id="frm-origine-titre">{titre}</h2>
          <div className="frm-fenetre-actions">
            {modifie && (
              <button type="button" className="btn btn-primary btn-sm" disabled title="Bientôt disponible">
                Rétablir le modèle d’origine
              </button>
            )}
            <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
          </div>
        </header>
        <div className="mod-fenetre-doc">
          {origine
            ? <PageFormulaire contenu={origine.contenu} nom={origine.nom} variables={origine.variables} libelle={titre} />
            : <PageEnChargement erreur={erreur} texte="Chargement du modèle d’origine…" />}
        </div>
      </dialog>
    </Modal>
  )
}
