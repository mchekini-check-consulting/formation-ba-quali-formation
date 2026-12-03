import { useState } from 'react'
import { adressePageReponse } from '../reponses/serviceReponses'

const CATEGORIES = { APPRENANT: 'Apprenant', FORMATEUR: 'Formateur', ENTREPRISE: 'Entreprise' }

// SCRUM-204 (choix de la BA) : lien personnel de chaque destinataire pour ce questionnaire, à copier, en attendant
// l'envoi automatique des e-mails (SCRUM-175). « A répondu » quand ses réponses sont enregistrées.
export function LiensReponse({ liens }) {
  const [copie, setCopie] = useState(null)
  const [erreur, setErreur] = useState('')

  async function copier(i, lien) {
    setErreur('')
    try {
      await navigator.clipboard.writeText(adressePageReponse(lien))
      setCopie(i)
    } catch {
      setErreur('Le lien n’a pas pu être copié. Réessayez.')
    }
  }

  return (
    <section className="fd-liens" aria-labelledby="fd-liens-titre">
      <h3 id="fd-liens-titre">Liens personnels pour répondre</h3>
      <ul>
        {liens.map((l, i) => (
          <li key={l.lien}>
            <span className="fd-liens-nom">{l.destinataire}<small>{CATEGORIES[l.categorie] || ''}</small></span>
            {l.repondu && <span className="pill fd-liens-ok">A répondu</span>}
            <button type="button" className="btn btn-line fd-liens-copier" onClick={() => { void copier(i, l.lien) }}>
              {copie === i ? 'Lien copié' : 'Copier le lien'}
            </button>
          </li>
        ))}
      </ul>
      {erreur && <p className="fd-liens-erreur" role="alert">{erreur}</p>}
    </section>
  )
}
