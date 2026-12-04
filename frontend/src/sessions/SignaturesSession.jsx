import { useEffect, useState } from 'react'
import { dateFr, signaturesSession } from './serviceApi'

// RG-S21 : couleur de chaque statut
const COULEURS = { EN_ATTENTE: 'sig-st-attente', OUVERTE: 'sig-st-attente', A_SIGNER_PAR_VOUS: 'sig-st-vous',
  SIGNEE: 'sig-st-signee', REFUSEE: 'sig-st-ko', EXPIREE: 'sig-st-ko', ANNULEE: 'sig-st-annulee' }

// SCRUM-262 (minimum, RG-S08) : dans l'onglet Documents, les exemplaires envoyés en signature (depuis la Bibliothèque
// ou plus tard la Session) et leur statut. Relancer, annuler, télécharger : suivi complet, autre US. Rien à afficher
// tant qu'aucun document n'est parti en signature.
export function SignaturesSession({ sessionId }) {
  const [demandes, setDemandes] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => {
    let actif = true
    signaturesSession(sessionId).then((d) => { if (actif) setDemandes(d) }).catch((e) => { if (actif) setErreur(e.message) })
    return () => { actif = false }
  }, [sessionId])

  if (erreur) return <p className="mod-erreur" role="alert">{erreur}</p>
  if (!demandes?.length) return null
  return (
    <section className="sig-session" aria-labelledby="sig-session-titre">
      <h2 id="sig-session-titre">Signatures électroniques</h2>
      <table className="sig-table">
        <thead>
          <tr><th scope="col">Document</th><th scope="col">Personne</th><th scope="col">Envoyé le</th><th scope="col">Statut</th></tr>
        </thead>
        <tbody>
          {demandes.map((d) => (
            <tr key={d.id}>
              <td><b>{d.document}</b><span className="sig-version">{d.version}</span></td>
              <td>{d.destinataire}</td>
              <td>{dateFr(d.date_envoi.slice(0, 10))}</td>
              <td><span className={`pill ${COULEURS[d.statut] || ''}`}>{d.statut_libelle}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
