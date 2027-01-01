import PanneauApprenant from '../apprenants/PanneauApprenant'
import PanneauFormateur from '../formateurs/PanneauFormateur'

// Panneau latéral « Nouveau formateur » (SCRUM-26, complété par SCRUM-119) ou « Nouvel apprenant » (SCRUM-27, complété
// par SCRUM-112), ouvert depuis la page Parties prenantes. « Annuler », la croix, Échap ou un clic à côté le ferment.
// onCree(partie, nonEnregistres) : appelé après l'enregistrement (formateur : noms des fichiers non enregistrés).
// SCRUM-295 : `partie` donnée -> fenêtre « Modifier » préremplie.
export function PanneauPartiePrenante({ type, partie, onFermer, onCree }) {
  return type === 'apprenant'
    ? <PanneauApprenant apprenant={partie} onFermer={onFermer} onCree={onCree} />
    : <PanneauFormateur formateur={partie} onFermer={onFermer} onCree={onCree} />
}
