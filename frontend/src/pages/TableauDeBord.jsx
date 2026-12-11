import { EnTetePage } from '../components/EnTetePage'

// Tableau de bord : vide pour l'instant (son contenu sera défini plus tard).
// Depuis SCRUM-19, la page d'arrivée après la connexion est Sessions et planning.
// Harmonisation sur Sessions : le titre va dans la barre du haut (EnTetePage)
function TableauDeBord() {
  return <EnTetePage titre="Bienvenue dans Quali-formation" />
}

export default TableauDeBord
