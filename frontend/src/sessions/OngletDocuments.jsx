import { useState } from 'react'
import { REPERES_QUALIOPI } from './regleFiche'

// SCRUM-178 : onglet Documents de la fiche session, front uniquement (aucun appel serveur). Message « aucun document »,
// « + Ajouter un document » désactivé (US suivantes) et « Voir les repères Qualiopi », qui affiche à droite la colonne
// des 11 repères (choix de la BA : colonne dans l'onglet, pas de maquette). Colonne masquée par défaut.
export function OngletDocuments() {
  const [reperes, setReperes] = useState(false)
  return (
    <div className={`od-grille${reperes ? ' avec-reperes' : ''}`}>
      {/* Demande de la BA : pas de titre, boutons compacts comme les autres onglets, « + Ajouter un document » tout à
          droite et « Voir les repères Qualiopi » à sa gauche */}
      <section className="card od-carte" aria-label="Documents de la session">
        <div className="od-actions">
          <button type="button" className="btn od-bouton" aria-expanded={reperes} aria-controls="od-reperes"
                  onClick={() => setReperes(!reperes)}>
            {reperes ? 'Masquer les repères Qualiopi' : 'Voir les repères Qualiopi'}
          </button>
          <button type="button" className="btn od-bouton" disabled>+ Ajouter un document</button>
        </div>
        <p className="od-vide">Aucun document envoyé ni programmé pour cette session.</p>
      </section>
      {reperes && (
        <aside className="card od-reperes" id="od-reperes" aria-labelledby="od-reperes-titre">
          <h2 id="od-reperes-titre">Repères Qualiopi</h2>
          <ul>
            {REPERES_QUALIOPI.map(({ nom, reference }) => (
              <li key={nom}><span className="od-nom">{nom}</span><span className="od-ref">{reference}</span></li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  )
}
