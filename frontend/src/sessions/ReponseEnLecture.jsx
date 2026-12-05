import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import { QuestionnaireEnLecture } from '../reponses/RepondreQuestionnaire'
import '../reponses/reponses.css'
import { reponseQuestionnaireSession } from './serviceApi'

// SCRUM-172 / SCRUM-174 : questionnaire répondu tel que le destinataire l'a vu, avec ses réponses, en lecture seule
// (ouvert par « Répondu le … » dans la fenêtre « Destinataires » d'un envoi, onglets Documents et Questionnaires)
export function ReponseEnLecture({ sessionId, reponse }) {
  const [donnees, setDonnees] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => {
    let actif = true
    reponseQuestionnaireSession(sessionId, reponse)
      .then((d) => { if (actif) setDonnees(d) }).catch((e) => { if (actif) setErreur(e) })
    return () => { actif = false }
  }, [sessionId, reponse])
  if (erreur) return <ErreurChargement erreur={erreur} />
  if (!donnees) return <p className="chargement">Chargement du questionnaire…</p>
  return <QuestionnaireEnLecture donnees={donnees} />
}
