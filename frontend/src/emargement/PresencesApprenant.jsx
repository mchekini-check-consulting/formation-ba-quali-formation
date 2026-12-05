import { useEffect, useState } from 'react'
import { Modal } from '../components/Modal'
import { dateCourte } from './reglesEmargement'
import { presencesApprenant } from './serviceEmargement'
import { StatutApprenant } from './SuiviApprenant'

// SCRUM-271 (2/2, RG-E25) : la fiche de l'apprenant, côté organisme, montre ses présences : chaque demi-journée ouverte,
// clôturée ou non émargée de ses sessions (sans celles d'où il a été retiré), de la plus récente à la plus ancienne.
export function BoutonPresences({ apprenant }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setOuvert(true)}
        aria-label={`Présences de ${apprenant.prenom} ${apprenant.nom}`}>Présences</button>
      {ouvert && <FenetrePresences apprenant={apprenant} onFermer={() => setOuvert(false)} />}
    </>
  )
}

function FenetrePresences({ apprenant, onFermer }) {
  const [presences, setPresences] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { presencesApprenant(apprenant.id).then((r) => setPresences(r.presences)).catch(setErreur) }, [apprenant.id])
  const titre = `Présences de ${apprenant.prenom} ${apprenant.nom}`
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="mod-fenetre em-presences" aria-modal="true" aria-label={titre}>
        <div className="em-fenetre-pdf-tete">
          <h2>{titre}</h2>
          <button type="button" className="btn btn-line btn-sm" onClick={onFermer}>Fermer</button>
        </div>
        {erreur && <p className="mod-erreur" role="alert">{erreur.message}</p>}
        {!erreur && !presences && <p className="chargement">Chargement des présences…</p>}
        {presences?.length === 0 && <p className="em-aide">Aucune demi-journée émargée pour le moment.</p>}
        {presences?.length > 0 && (
          <table className="em-table">
            <thead><tr><th scope="col">Date</th><th scope="col">Formation</th><th scope="col">Statut</th></tr></thead>
            <tbody>
              {presences.map((p) => (
                <tr key={p.feuille_id}>
                  <td>{dateCourte(p.date)} · {p.periode_libelle}</td>
                  <td>{p.formation}</td>
                  <td>
                    {p.statut === 'NON_EMARGEE'
                      ? <span className="pill em-p-ko">Non émargée</span>
                      : <StatutApprenant apprenant={p} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </dialog>
    </Modal>
  )
}
