import { useRef, useState } from 'react'

// SCRUM-267 (RG-E49) : bouton « Importer ▾ » en haut de la feuille pas encore lancée (gestionnaire) :
// « Depuis la formation » (modèles de feuille de la formation, avec leur date de modification ; grisé s'il n'y en a
// aucun), « Depuis mon ordinateur » (choix d'un .docx) et, quand un autre modèle est utilisé, « Revenir au modèle par
// défaut ». Le choix vaut pour toute la session. `onChoisir(corps)` et `onImporter(fichier)` appellent le serveur.
const dateCourte = (iso) => new Date(iso).toLocaleDateString('fr-FR')

export function MenuImporter({ modele, modelesFormation, onChoisir, onImporter }) {
  const [ouvert, setOuvert] = useState(false)
  const [formation, setFormation] = useState(false)
  const fichier = useRef(null)
  const fermer = () => { setOuvert(false); setFormation(false) }
  const autreModele = modele.source !== 'DEFAUT'
  return (
    <span className="em-menu em-importer">
      <button type="button" className="btn btn-line btn-sm" aria-haspopup="menu" aria-expanded={ouvert}
        onClick={() => { setOuvert(!ouvert); setFormation(false) }}>Importer ▾</button>
      <input ref={fichier} type="file" accept=".docx" hidden aria-label="Fichier Word du modèle de feuille"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImporter(f) }} />
      {ouvert && (
        <span className="em-menu-liste em-menu-large" role="menu">
          <button type="button" role="menuitem" disabled={!modelesFormation.length} aria-expanded={formation}
            onClick={() => setFormation(!formation)}>
            Depuis la formation{!modelesFormation.length && <span className="em-aide"> · aucun modèle de feuille</span>}
          </button>
          {formation && modelesFormation.map((m) => (
            <button key={m.id} type="button" role="menuitem" className="em-sous-choix"
              onClick={() => { fermer(); onChoisir({ source: 'FORMATION', modele: m.id }) }}>
              {m.nom} <span className="em-aide">· modifié le {dateCourte(m.date_maj)}</span>
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => { fermer(); fichier.current.click() }}>Depuis mon ordinateur</button>
          {autreModele && (
            <button type="button" role="menuitem" onClick={() => { fermer(); onChoisir({ source: 'DEFAUT' }) }}>
              Revenir au modèle par défaut <span className="em-aide">· modèle actuel : {modele.nom}</span>
            </button>
          )}
        </span>
      )}
    </span>
  )
}
