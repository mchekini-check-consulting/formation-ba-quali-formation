import { useContext } from 'react'
import { createPortal } from 'react-dom'
import { EmplacementEnTete } from './emplacementEnTete'

// Maquette E3 : l'en-tête est une carte blanche commune à toutes les pages (Layout) : à gauche le titre de la page, à
// droite ses boutons, puis la cloche et le profil. La coque fournit l'emplacement du titre ; une page y dépose son
// titre et ses boutons avec <EnTetePage>. Hors de la coque (tests d'une page seule), l'en-tête reste dans la page.
// `dansLaPage` (page Formations) : titre et boutons sous la barre du haut, qui garde la cloche et le profil.

export function EnTetePage({ titre, dansLaPage = false, children }) {
  const emplacement = useContext(EmplacementEnTete)
  const contenu = (
    <>
      <h1>{titre}</h1>
      {children}
    </>
  )
  return emplacement && !dansLaPage ? createPortal(contenu, emplacement) : <div className="page-head">{contenu}</div>
}
