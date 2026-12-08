import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import PanneauEntreprise from '../entreprises/PanneauEntreprise'
import { initialesEntreprise, nombreSalaries, texteInterlocuteur } from './regleFiche'
import { entreprisesSession } from './serviceApi'

// SCRUM-181 (maquettes SCRUM-181_01 et 02) : onglet Entreprises de la fiche session, en lecture seule. Entreprises
// clientes dont au moins un salarié est inscrit (GET /sessions/<id>/entreprises/), interlocuteur et salariés inscrits.
// « + Nouvelle entreprise cliente » (demande de la BA) ouvre la fenêtre de création d'entreprise cliente de la SCRUM-113,
// telle quelle ; l'entreprise créée apparaîtra dans la liste dès qu'un de ses salariés sera inscrit (SCRUM-179).
// La liste est relue à chaque ouverture de l'onglet (après un ajout ou un retrait d'apprenant).
export function OngletEntreprises({ session, lectureSeule = false }) {
  const [entreprises, setEntreprises] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [creation, setCreation] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    entreprisesSession(session.id).then((r) => setEntreprises(r.entreprises)).catch(setErreurChargement)
  }, [session.id])

  if (!entreprises) {
    return (
      <div className="card fs-vide">
        {erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement des entreprises…</p>}
      </div>
    )
  }
  return (
    <section className="card oa-carte" aria-labelledby="oe-titre">
      <div className="oa-tete">
        <h2 id="oe-titre">Entreprises clientes <span className="oa-places">· {entreprises.length}</span></h2>
        {!lectureSeule && (
          <button type="button" className="btn btn-line oe-inscrire" onClick={() => { setMessage(null); setCreation(true) }}>
            + Nouvelle entreprise cliente
          </button>
        )}
      </div>
      {message && (
        <div className="sp-bandeau oe-bandeau" role="status">
          <Icone nom="check" taille={18} epaisseur={2.4} /><span>{message}</span>
          <button type="button" className="sp-fermer" aria-label="Fermer le message" onClick={() => setMessage(null)}><Icone nom="x" taille={18} /></button>
        </div>
      )}
      <p className="oe-aide">Une entreprise apparaît dès qu’un de ses salariés est inscrit.</p>
      {entreprises.length === 0
        ? (
          <div className="oe-vide">
            <p className="oe-vide-titre">Aucune entreprise</p>
            <p>Tous les apprenants sont inscrits à titre individuel.</p>
          </div>
        )
        : (
          <table className="oa-table">
            <thead>
              <tr><th scope="col" aria-label="Initiales" /><th scope="col">Entreprise</th><th scope="col">Salariés inscrits</th></tr>
            </thead>
            <tbody>
              {entreprises.map((e) => (
                <tr key={e.id}>
                  <td className="oa-col-avatar"><span className="oe-initiales" aria-hidden="true">{initialesEntreprise(e.raison_sociale)}</span></td>
                  <td><b>{e.raison_sociale}</b>{e.interlocuteur && <span>{texteInterlocuteur(e.interlocuteur)}</span>}</td>
                  <td>
                    <b>{nombreSalaries(e.apprenants.length)}</b>
                    <span>{e.apprenants.map((a) => `${a.prenom} ${a.nom}`).join(', ')}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      {creation && (
        <PanneauEntreprise onFermer={() => setCreation(false)} onCree={(e) => {
          setCreation(false)
          setMessage(`L’entreprise cliente « ${e.raison_sociale} » a été créée. Elle apparaîtra ici dès qu’un de ses salariés sera inscrit.`)
        }} />
      )}
    </section>
  )
}
