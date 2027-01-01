import Icone from './Icone'

// SCRUM-295 : boutons d'une ligne de liste (Parties prenantes) : « Modifier » (crayon) et, si onSupprimer est donné,
// « Supprimer » (corbeille). `nom` complète leur libellé pour les lecteurs d'écran (« Modifier Claire Martin »).
export function BoutonsLigne({ nom, onModifier, onSupprimer }) {
  return (
    <span className="ligne-actions">
      <button type="button" className="ligne-action" aria-label={`Modifier ${nom}`} title="Modifier" onClick={onModifier}>
        <Icone nom="pen" taille={16} />
      </button>
      {onSupprimer && (
        <button type="button" className="ligne-action ligne-action-danger" aria-label={`Supprimer ${nom}`} title="Supprimer"
                onClick={onSupprimer}>
          <Icone nom="trash" taille={16} />
        </button>
      )}
    </span>
  )
}
