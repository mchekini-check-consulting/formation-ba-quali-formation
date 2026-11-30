import { useEffect, useState } from 'react'
import { PageEnChargement } from '../components/ErreurChargement'
import { Modal } from '../components/Modal'
import { DocumentModele } from './DocumentModele'
import { obtenirModele } from './serviceApi'

// SCRUM-219, SCRUM-247 (maquette SCRUM-247-3) : « Voir le document type » depuis l'éditeur d'un modèle de la
// formation : le document type du compte, en lecture seule. RG39 : `onRetablir` (document affiché différent du
// document type) ajoute « Rétablir le document type », qui demande confirmation dans l'éditeur.
export function FenetreGenerique({ modele, onFermer, onRetablir = null }) {
  const [generique, setGenerique] = useState(null)
  const [erreur, setErreur] = useState(null)

  useEffect(() => {
    let actif = true
    obtenirModele(modele.type).then((g) => { if (actif) setGenerique(g) })
      .catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [modele.type])

  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre" aria-modal="true" aria-labelledby="mod-generique-titre">
        <header className="mod-fenetre-tete">
          <h2 id="mod-generique-titre">{modele.nom} · Document type</h2>
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
        </header>
        <div className="mod-fenetre-doc doc-zone">
          {generique
            ? <DocumentModele contenu={generique.contenu} variables={generique.variables} nom={`${modele.nom} · Document type`} />
            : <PageEnChargement erreur={erreur} texte="Chargement du document type…" />}
        </div>
        <footer className="mod-fenetre-pied">
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
          {onRetablir && <button type="button" className="btn btn-primary btn-sm" onClick={onRetablir}>Rétablir le document type</button>}
        </footer>
      </dialog>
    </Modal>
  )
}
