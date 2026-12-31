import { useState } from 'react'
import { FenetreApprenantAjoute } from './FenetreApprenantAjoute'
import { FenetreDestinataires } from './FenetreDestinataires'
import { envoisSession } from './serviceApi'

// SCRUM-294 : après « Modifier la session », une fenêtre « Que doit recevoir … ? » (SCRUM-199) par apprenant ajouté, une
// à la fois, comme dans l'onglet Apprenants. `arrivees` : celles qui ont quelque chose à proposer ; `onTermine(messages)`
// à la dernière, avec les messages de confirmation de chaque apprenant.
export function ArriveesModification({ session, arrivees, onTermine }) {
  const [restantes, setRestantes] = useState(arrivees)
  const [messages, setMessages] = useState([])
  const [envoiOuvert, setEnvoiOuvert] = useState(null)

  function suivante(texte) {
    const tous = texte ? [...messages, texte] : messages
    setMessages(tous)
    if (restantes.length === 1) onTermine(tous)
    setRestantes((liste) => liste.slice(1))
  }
  async function ouvrirEnvoi(id) {
    try {
      const { envois } = await envoisSession(session.id)
      setEnvoiOuvert(envois.find((e) => e.id === id) || null)
    } catch {
      setEnvoiOuvert(null) // envois illisibles : la fenêtre d'arrivée reste ouverte
    }
  }

  return (
    <>
      {restantes.length > 0 && (
        <FenetreApprenantAjoute key={restantes[0].apprenant.id} session={session} arrivee={restantes[0]}
                                onTermine={suivante} onOuvrirEnvoi={ouvrirEnvoi} />
      )}
      {envoiOuvert && (
        <FenetreDestinataires sessionId={session.id} envoi={envoiOuvert} categorie={null} onFermer={() => setEnvoiOuvert(null)} />
      )}
    </>
  )
}
