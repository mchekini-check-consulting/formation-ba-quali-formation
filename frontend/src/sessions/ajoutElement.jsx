import { useState } from 'react'
import { useBloquerOuvertureFichier } from './depotFichier'
import { FenetreDateEnvoi } from './FenetreDateEnvoi'
import { dateHeurePassee } from './regleEnvoi'
import { lendemain } from './reglePlanType'
import { ajouterElementEnvoi } from './serviceApi'

// SCRUM-202 : ajout d'un fichier à un envoi « Document à ajouter » (frise et tableau de l'onglet Documents). Date passée :
// fenêtre « Date d'envoi » (`fenetreDate`, à afficher) préremplie avec demain 09:00 ; « Annuler » : rien n'est ajouté.
export function useAjoutElement(session, maintenant, onRemplacer, onMessage) {
  const [dateDemandee, setDateDemandee] = useState(null) // { envoi, element }
  useBloquerOuvertureFichier() // fichier lâché à côté d'une carte : pas ouvert par le navigateur

  async function ajouter(envoi, element, date = null) {
    try {
      const corps = { type: element.type, reference: element.reference, ...(date ? { date: date.date, heure: date.heure } : {}) }
      onRemplacer(await ajouterElementEnvoi(session.id, envoi.id, corps))
    } catch (e) {
      onMessage(e.message)
    }
  }
  function choisi(envoi, element) {
    if (dateHeurePassee(envoi.date, envoi.heure, maintenant)) setDateDemandee({ envoi, element })
    else void ajouter(envoi, element)
  }
  const fenetreDate = dateDemandee && (
    <FenetreDateEnvoi nomEnvoi={dateDemandee.envoi.nom_plan || dateDemandee.element.nom} {...lendemain(maintenant)}
                      proposee={lendemain(maintenant)} onAnnuler={() => setDateDemandee(null)}
                      onValider={(date, heure) => {
                        const { envoi, element } = dateDemandee
                        setDateDemandee(null)
                        void ajouter(envoi, element, { date, heure })
                      }} />
  )
  return { choisi, fenetreDate }
}
